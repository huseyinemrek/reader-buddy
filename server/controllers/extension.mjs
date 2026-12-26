// Serves the browser extension, made for the address it is taken from.
import { buildExtensionZipAsync } from '../../extension/build.mjs';
import { Refusal } from '../http.mjs';

export function createExtensionController({ buildZip = buildExtensionZipAsync } = {}) {
    return {
        download: async ({ headers }) => {
            try { return { bytes: await buildZip(headers.host), type: 'application/zip', download: 'reader-extension.zip' }; }
            catch { throw new Refusal(500, 'server.noExtension'); }
        }
    };
}
