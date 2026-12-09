// Builds the page into one classic script (IIFE) plus static files.
//   node web/build.mjs [outDir]     (default: dist)
import { build } from 'vite';
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(process.argv[2] ?? 'dist');

await build({
  configFile: false,
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: true,
    lib: { entry: path.join(here, 'app.js'), name: 'notesApp', formats: ['iife'], fileName: () => 'notes.js' },
    minify: true,
  },
});
await mkdir(outDir, { recursive: true });
for (const f of ['index.html', 'style.css']) await copyFile(path.join(here, f), path.join(outDir, f));
console.log(`page built into ${outDir}`);
