// Serves the browser extension zip built in memory once per process.
import { buildExtensionZipAsync } from '../../extension/build.mjs';
import { Refusal } from '../http.mjs';

export function createExtensionController({ buildZip = buildExtensionZipAsync } = {}) {
    let archive = null;
    return {
        download: async () => {
            archive ||= Promise.resolve().then(buildZip).catch(error => {
                archive = null;
                throw error;
            });
            try {
                const bytes = await archive;
                return { bytes, type: 'application/zip', download: 'reader-extension.zip' };
            } catch {
                throw new Refusal(500, 'server.noExtension');
            }
        }
    };
}
