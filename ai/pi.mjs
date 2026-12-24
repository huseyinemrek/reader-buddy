// Pi, loaded in one place, so that what it needs of Node is there first.
import zlib from 'node:zlib';

// shortcut: Pi asks for Node 22.19; older ones lack only this function, which Pi's network library names when it loads. Drop it once every machine has 22.19.
zlib.createZstdDecompress ??= () => { throw new Error('zstd is not in this Node.'); };
export const pi = await import('@earendil-works/pi-coding-agent');
