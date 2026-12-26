// Starts the server with the settings of the environment.
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.mjs';
import { ownAddresses, resolveFirebaseConfig } from './middleware/auth.mjs';
import { importAccounts, importLibrary } from './services/import.mjs';

const home = process.env.DATA_DIR || path.join(import.meta.dirname, '../data');
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT) || 3500;
const authEnabled = process.env.DISABLE_AUTH !== 'true' && Boolean(resolveFirebaseConfig(process.env));

// Without sign-in configured, the library opens only on this computer, unless HOME_NETWORK=true lets in whoever is on the same network.
const homeNetwork = !authEnabled && process.env.HOME_NETWORK === 'true';
if (!authEnabled && !homeNetwork && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
    console.error('Giriş ayarlanmamış; sunucu yalnız bu bilgisayarda çalışır.');
    process.exit(1);
}

const folder = path.join(home, 'ink');
// The old library is brought over once, and wholly or not at all.
if (!fs.existsSync(folder) && fs.existsSync(path.join(home, 'reader.db'))) {
    const part = `${folder}.part`;
    fs.rmSync(part, { recursive: true, force: true });
    console.log('Eski kütüphane aktarıldı:', JSON.stringify((authEnabled ? importAccounts : importLibrary)(home, part)));
    fs.renameSync(part, folder);
}
fs.mkdirSync(folder, { recursive: true });
const app = createApp({ folder });
app.server.listen(port, homeNetwork ? '0.0.0.0' : host, () => {
    for (const name of homeNetwork ? ['localhost', ...ownAddresses()] : [host === '0.0.0.0' ? 'localhost' : host]) console.log(`Ink Reader: http://${name}:${port}`);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.close().then(() => process.exit(0)));
