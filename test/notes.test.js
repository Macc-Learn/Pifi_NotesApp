import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { MAX_NOTES, MAX_TEXT, NotesStore } from '../server/notes.js';

async function tmpStore() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'notes-'));
  return { dir, file: path.join(dir, 'notes.json'), cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('add, update, delete, clear done; rev counts changes', async () => {
  const t = await tmpStore();
  const s = new NotesStore(t.file);
  await s.load();
  const a = await s.add('  buy   milk ');
  assert.equal(a.text, 'buy milk', 'whitespace tidied');
  const b = await s.add('call mum');
  await s.update(a.id, { done: true });
  await s.update(b.id, { text: 'call mum tonight' });
  assert.deepEqual(s.list().notes.map((n) => [n.text, n.done]), [['buy milk', true], ['call mum tonight', false]]);
  assert.deepEqual(await s.clearDone(), { cleared: 1 });
  assert.deepEqual(await s.remove(b.id), { deleted: b.id });
  assert.equal(s.list().notes.length, 0);
  assert.equal(s.rev, 6);
  await t.cleanup();
});

test('bad input is refused with a code, and nothing changes', async () => {
  const t = await tmpStore();
  const s = new NotesStore(t.file);
  await s.add('ok');
  for (const [fn, code] of [
    [() => s.add(''), 'BAD_REQUEST'],
    [() => s.add('x'.repeat(MAX_TEXT + 1)), 'BAD_REQUEST'],
    [() => s.add(42), 'BAD_REQUEST'],
    [() => s.update('nope', { done: true }), 'NOT_FOUND'],
    [() => s.update(s.notes[0].id, { done: 'yes' }), 'BAD_REQUEST'],
    [() => s.remove(undefined), 'BAD_REQUEST'],
  ]) {
    await assert.rejects(fn(), (e) => e.code === code);
  }
  assert.equal(s.list().notes.length, 1);
  assert.equal(s.rev, 1);
  await t.cleanup();
});

test('the list is capped so it always fits in one PiFi message', async () => {
  const t = await tmpStore();
  const s = new NotesStore(t.file);
  let full;
  for (let i = 0; i < MAX_NOTES + 5 && !full; i++) {
    try {
      await s.add(`${i} `.padEnd(MAX_TEXT, 'x'));
    } catch (e) {
      full = e;
    }
  }
  assert.equal(full?.code, 'FULL');
  assert.ok(Buffer.byteLength(JSON.stringify(s.list())) < 60 * 1024, 'list reply stays under the 64 KiB frame limit');
  await t.cleanup();
});

test('notes survive a restart; the file is private and written atomically', async () => {
  const t = await tmpStore();
  const s = new NotesStore(t.file);
  await Promise.all([s.add('one'), s.add('two'), s.add('three')]);
  const again = new NotesStore(t.file);
  await again.load();
  assert.equal(again.list().notes.length, 3);
  assert.equal(again.rev, s.rev);
  if (process.platform !== 'win32') assert.equal((await stat(t.file)).mode & 0o777, 0o600);
  assert.deepEqual((await readdir(t.dir)).filter((f) => f.endsWith('.tmp')), []);
  await t.cleanup();
});

test('a damaged file is set aside, not lost, and the app starts empty', async () => {
  const t = await tmpStore();
  await writeFile(t.file, '{ not json');
  const logs = [];
  const s = new NotesStore(t.file, { log: (m) => logs.push(m), now: () => 123 });
  await s.load();
  assert.equal(s.list().notes.length, 0);
  assert.equal(await readFile(`${t.file}.corrupt-123`, 'utf8'), '{ not json');
  assert.match(logs[0], /unreadable/);
  await t.cleanup();
});
