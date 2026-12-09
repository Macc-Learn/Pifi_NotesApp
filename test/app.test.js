// Runs the real backend (server/index.js) against a tiny stand-in for PiFi that
// speaks the app protocol: hello -> welcome -> ready, then requests and events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function fakePifi() {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, path: '/app' });
  await new Promise((r) => wss.once('listening', r));
  const token = 'a'.repeat(64);
  const state = { ws: undefined, hello: undefined, ready: false, events: [], pending: new Map(), next: 1 };
  wss.on('connection', (ws) => {
    state.ws = ws;
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === 'hello') {
        state.hello = m.payload;
        ws.send(JSON.stringify({ v: 1, type: 'welcome', payload: { name: 'notes' } }));
      } else if (m.type === 'ready') state.ready = true;
      else if (m.type === 'event') state.events.push(m.payload);
      else if (m.type === 'response') {
        const p = state.pending.get(m.id);
        state.pending.delete(m.id);
        if (m.error) p?.reject(Object.assign(new Error(m.error.message), { code: m.error.code }));
        else p?.resolve(m.payload);
      }
    });
  });
  const request = (op, payload) =>
    new Promise((resolve, reject) => {
      const id = String(state.next++);
      state.pending.set(id, { resolve, reject });
      state.ws.send(JSON.stringify({ v: 1, type: 'request', id, payload: { op, payload } }));
    });
  return { url: `ws://127.0.0.1:${wss.address().port}/app`, token, state, request, close: () => new Promise((r) => wss.close(r)) };
}

const waitFor = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

test('the backend connects, answers every op, and announces changes', async () => {
  const pifi = await fakePifi();
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'notes-data-'));
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: { PATH: process.env.PATH, PIFI_URL: pifi.url, PIFI_APP_NAME: 'notes', PIFI_APP_TOKEN: pifi.token, PIFI_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (c) => (stderr += c));
  try {
    await waitFor(() => pifi.state.ready);
    assert.equal(pifi.state.hello.name, 'notes');
    assert.equal(pifi.state.hello.token, pifi.token);

    assert.deepEqual(await pifi.request('list'), { rev: 0, notes: [] });
    const a = await pifi.request('add', { text: 'water the plants' });
    await waitFor(() => pifi.state.events.length === 1);
    assert.deepEqual(pifi.state.events[0], { name: 'changed', data: { rev: 1 } });
    await pifi.request('update', { id: a.id, done: true });
    assert.deepEqual(await pifi.request('clear-done'), { cleared: 1 });
    await assert.rejects(pifi.request('delete', { id: a.id }), (e) => e.code === 'NOT_FOUND');
    await assert.rejects(pifi.request('add', { text: '' }), (e) => e.code === 'BAD_REQUEST');
    await assert.rejects(pifi.request('rm -rf'), (e) => e.code === 'NOT_FOUND');
    await pifi.request('add', { text: 'kept' });

    // Stored in PIFI_DATA_DIR, not in the app folder.
    const saved = JSON.parse(await readFile(path.join(dataDir, 'notes.json'), 'utf8'));
    assert.deepEqual(saved.notes.map((n) => n.text), ['kept']);

    // PiFi asks it to stop: it exits cleanly (code 0).
    const exited = new Promise((r) => child.on('exit', r));
    pifi.state.ws.send(JSON.stringify({ v: 1, type: 'shutdown', payload: { graceMs: 5000, reason: 'test' } }));
    assert.equal(await exited, 0, stderr);
  } finally {
    child.kill();
    await pifi.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
