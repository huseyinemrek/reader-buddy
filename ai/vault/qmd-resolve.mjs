// Checks whether the optional @tobilu/qmd package is installed without loading its native runtime.
export function canResolveQmd() {
    try { import.meta.resolve('@tobilu/qmd'); return true; }
    catch { return false; }
}
