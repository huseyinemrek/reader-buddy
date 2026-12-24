// node tools/import-library.mjs old-data new-data
import path from 'node:path';
import { importLibrary } from '../server/services/import.mjs';

const [from, to] = process.argv.slice(2);
if (!from || !to || path.resolve(from) === path.resolve(to)) { console.error('node tools/import-library.mjs old-data new-data'); process.exit(2); }
console.log(JSON.stringify(importLibrary(from, to)));
