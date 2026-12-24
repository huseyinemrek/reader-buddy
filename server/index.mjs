import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app.mjs';
import { resolveFirebaseConfig } from './middleware/auth.mjs';
import { importLibrary } from './services/import.mjs';

const home = process.env.DATA_DIR || path.join(import.meta.dirname, '../data');
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT) || 3500;
const authEnabled = process.env.DISABLE_AUTH !== 'true' && Boolean(resolveFirebaseConfig(process.env));

// Without sign-in configured, the library opens only on this computer.
if (!authEnabled && !['127.0.0.1', 'localhost', '::1'].includes(host)) {
    console.error('Giriş ayarlanmamış; sunucu yalnız bu bilgisayarda çalışır.');
    process.exit(1);
}

const folder = path.join(home, 'ink');
if (!fs.existsSync(path.join(folder, 'ink.db')) && fs.existsSync(path.join(home, 'reader.db'))) {
    fs.mkdirSync(folder, { recursive: true });
    console.log('Eski kütüphane aktarıldı:', JSON.stringify(importLibrary(home, folder)));
}
fs.mkdirSync(folder, { recursive: true });
const app = createApp({ folder });
app.server.listen(port, host, () => console.log(`Ink Reader: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.close().then(() => process.exit(0)));
