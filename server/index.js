// PiFi-Notes backend. PiFi starts this process and passes PIFI_URL, PIFI_APP_NAME,
// PIFI_APP_TOKEN and PIFI_DATA_DIR; @pifi/sdk handles the connection.
//
// Requests from the page arrive as { op, payload }:
//   list                          -> { rev, notes }
//   add        { text }           -> the new note
//   update     { id, text?, done? } -> the updated note
//   delete     { id }             -> { deleted }
//   clear-done                    -> { cleared }
// After every change it emits a tiny "changed" event ({ rev }); open pages
// re-fetch the list, so every phone stays in sync.
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { createApp } from '@pifi/sdk';
import { NotesError, NotesStore } from './notes.js';

const app = createApp();
if (!app.dataDir) throw new Error('PIFI_DATA_DIR is not set (PiFi 0.3 or newer gives every app a data folder)');
await mkdir(app.dataDir, { recursive: true });
const store = new NotesStore(path.join(app.dataDir, 'notes.json'), { log: (m) => app.log('warn', m) });
await store.load();

const announce = () => app.emit('changed', { rev: store.rev });

app.onRequest(async (req) => {
  const op = req?.op;
  const p = req?.payload ?? {};
  switch (op) {
    case 'list':
      return store.list();
    case 'add': {
      const note = await store.add(p.text);
      announce();
      return note;
    }
    case 'update': {
      const note = await store.update(p.id, { text: p.text, done: p.done });
      announce();
      return note;
    }
    case 'delete': {
      const r = await store.remove(p.id);
      announce();
      return r;
    }
    case 'clear-done': {
      const r = await store.clearDone();
      if (r.cleared) announce();
      return r;
    }
    default:
      throw new NotesError('NOT_FOUND', `unknown op "${op}"`);
  }
});

app.onShutdown(async () => {
  await store.chain; // let a save in progress finish
});

await app.start();
console.log(`notes: ready (${store.notes.length} notes)`);
