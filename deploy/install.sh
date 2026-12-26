#!/usr/bin/env bash
# Puts a built release in place of the running one; if the new one does not answer, the one before goes on.
#   sudo bash deploy/install.sh /path/to/release
# The first time it takes over from the old reader.service on the same port. The old application and its data stay as they are.
set -euo pipefail

release=$(realpath -- "${1:?release folder}")
root=${INK_ROOT:-/opt/reader} settings=${INK_SETTINGS:-/etc/reader/reader.env} units=${INK_UNITS:-/etc/systemd/system}
app=$root/ink node=$root/node/bin/node new=$root/ink.new before=$root/ink.before

test -x "$node" && test -f "$settings"
test -f "$release/server/index.mjs" && test -d "$release/node_modules" && test -f "$release/frontend/dist/index.html"
exec 9>"$root/.ink-install.lock"; flock 9

read -r port data < <("$node" --env-file="$settings" -p '`${process.env.PORT || 3500} ${process.env.DISABLE_AUTH === "true" ? "" : process.env.DATA_DIR || ""}`')
[[ $data = /* && $data != "$root"/* && -d $data ]] || { echo "DATA_DIR must be a folder outside $root, with sign-in on." >&2; exit 1; }
answers() { [ "$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 2 "http://127.0.0.1:$port/api/books")" = 401 ]; }   # closed to whoever is not signed in

was=''
if systemctl is-active --quiet ink-reader.service; then was=ink-reader.service
elif systemctl is-active --quiet reader.service; then was=reader.service
fi
rm -rf -- "$new"; cp -a -- "$release" "$new"; chown -R root:root "$new"; chmod 755 "$new"
install -m 644 "$release/deploy/ink-reader.service" "$units/ink-reader.service"; systemctl daemon-reload

back() {
    trap - EXIT
    echo 'The new release did not answer; the one before goes on.' >&2
    journalctl -u ink-reader.service -n 20 --no-pager >&2 || true
    systemctl stop ink-reader.service || true
    if [ -d "$before" ]; then rm -rf -- "$app"; mv -- "$before" "$app"; fi
    if [ -n "$was" ]; then systemctl start "$was"; fi
    exit 1
}
if [ -n "$was" ]; then systemctl stop "$was"; fi
trap back EXIT
# Nobody writes now: the databases of the new application are kept as they were, the last five times.
if [ -d "$data/ink" ]; then
    backups=$data/backups; install -d -m 700 "$backups"
    (cd "$data" && find ink -name '*.db*' -print0 | tar --null -czf "$backups/$(date +%Y%m%d-%H%M%S).tar.gz" -T -)
    ls -1t "$backups"/*.tar.gz | tail -n +6 | xargs -r rm --
fi
rm -rf -- "$before"; if [ -d "$app" ]; then mv -- "$app" "$before"; fi
mv -- "$new" "$app"
systemctl start ink-reader.service
# The first start brings the old library over, which may take minutes.
for _ in $(seq "${INK_WAIT:-300}"); do
    if answers; then
        trap - EXIT
        systemctl enable --quiet ink-reader.service
        if [ "$was" = reader.service ]; then systemctl disable --quiet reader.service; fi
        echo 'The new release is running.'; exit 0
    fi
    systemctl is-active --quiet ink-reader.service || break
    sleep 1
done
exit 1
