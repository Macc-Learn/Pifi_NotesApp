// The manifest and icon follow PiFi's rules (checked again by the Pi before it
// sends the icon to a phone): a relative .svg/.png inside the folder, at most
// 32 KiB, and an SVG with no scripts, event handlers or outside links.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('pifi.json names a valid icon and an https front-end', async () => {
  const m = JSON.parse(await readFile(path.join(root, 'pifi.json'), 'utf8'));
  assert.equal(m.name, 'notes', 'the install folder must be named "notes" too');
  assert.match(m.frontend, /^https:\/\//);
  assert.match(m.icon, /^[\w-]+(\/[\w-]+)*\.(svg|png)$/);
  const file = path.join(root, m.icon);
  assert.ok((await stat(file)).size <= 32 * 1024, 'icon must be at most 32 KiB');
  const svg = await readFile(file, 'utf8');
  assert.match(svg, /^\s*<svg[\s>]/);
  for (const bad of [/<script/i, /<foreignobject/i, /\son[a-z]+\s*=/i, /javascript:/i, /<!entity/i, /\bhref\s*=\s*["']\s*(?!#)/i]) {
    assert.doesNotMatch(svg, bad);
  }
});
