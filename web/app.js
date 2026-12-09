// The Notes page. It runs inside the PiFi Shell's sandboxed frame and talks to
// the notes backend on the Pi only through @pifi/client.
import { connect } from '@pifi/client';

const $ = (id) => document.getElementById(id);
let pifi;
let notes = [];
let rev = -1;
let editing = null; // id of the note being edited

function showError(message) {
  $('error').textContent = message;
  $('error').hidden = !message;
}

function explain(err) {
  switch (err?.code) {
    case 'FULL': return 'The list is full. Clear some notes first.';
    case 'NOT_FOUND': return 'That note was already deleted (maybe on another phone).';
    case 'DISCONNECTED': return 'Not connected to your Pi right now. Try again in a moment.';
    case 'APP_NOT_RUNNING': return 'The Notes app is not running on your Pi. Start it from the dashboard.';
    default: return err?.message || 'Something went wrong.';
  }
}

async function call(op, payload) {
  showError('');
  try {
    return await pifi.request(op, payload);
  } catch (err) {
    showError(explain(err));
    throw err;
  }
}

async function refresh() {
  try {
    const res = await call('list');
    notes = res.notes;
    rev = res.rev;
    render();
  } catch {
    /* shown by call() */
  }
}

function button(label, cls, onClick, aria) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (cls) b.className = cls;
  if (aria) b.setAttribute('aria-label', aria);
  b.addEventListener('click', onClick);
  return b;
}

function render() {
  const list = $('list');
  list.replaceChildren();
  // Open notes first, then done; each group oldest first.
  const sorted = [...notes].sort((a, b) => Number(a.done) - Number(b.done) || a.createdAt - b.createdAt);
  for (const n of sorted) {
    const li = document.createElement('li');
    li.className = n.done ? 'item done' : 'item';

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = n.done;
    box.setAttribute('aria-label', `Done: ${n.text}`);
    box.addEventListener('change', () => void call('update', { id: n.id, done: box.checked }).then(refresh, refresh));
    li.append(box);

    if (editing === n.id) {
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 500;
      input.value = n.text;
      input.setAttribute('aria-label', 'Edit note');
      const save = async () => {
        try { await call('update', { id: n.id, text: input.value }); editing = null; await refresh(); } catch { /* shown */ }
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') void save();
        if (e.key === 'Escape') { editing = null; render(); }
      });
      const actions = document.createElement('span');
      actions.className = 'actions';
      actions.append(button('Save', '', () => void save()), button('Cancel', 'secondary', () => { editing = null; render(); }));
      li.append(input, actions);
      list.append(li);
      queueMicrotask(() => input.focus());
      continue;
    }

    const text = document.createElement('span');
    text.className = 'text';
    text.textContent = n.text; // text, never HTML
    const actions = document.createElement('span');
    actions.className = 'actions';
    actions.append(
      button('Edit', 'secondary', () => { editing = n.id; render(); }, `Edit: ${n.text}`),
      button('Delete', 'danger', () => void call('delete', { id: n.id }).then(refresh, refresh), `Delete: ${n.text}`),
    );
    li.append(text, actions);
    list.append(li);
  }
  const open = notes.filter((n) => !n.done).length;
  $('empty').hidden = notes.length > 0;
  $('footer').hidden = notes.length === 0;
  $('count').textContent = `${open} left`;
  $('clear').disabled = notes.length === open;
}

async function add() {
  const text = $('new').value.trim();
  if (!text) return;
  $('add').disabled = true;
  try {
    await call('add', { text });
    $('new').value = '';
    await refresh();
  } catch {
    /* shown */
  } finally {
    $('add').disabled = false;
    $('new').focus();
  }
}

async function main() {
  try {
    pifi = await connect();
  } catch (err) {
    $('status').textContent = err.message; // "Open this app from your PiFi dashboard."
    return;
  }
  pifi.onStatus((s) => {
    $('status').textContent = s === 'online' ? 'Saved on your Pi.' : 'Reconnecting…';
    $('new').disabled = $('add').disabled = s !== 'online';
    if (s === 'online') void refresh();
  });
  // Another phone (or this one) changed something: fetch the new list.
  pifi.on('changed', (data) => { if (data?.rev !== rev) void refresh(); });

  $('add').addEventListener('click', () => void add());
  $('new').addEventListener('keydown', (e) => { if (e.key === 'Enter') void add(); });
  $('clear').addEventListener('click', () => void call('clear-done').then(refresh, refresh));
  await refresh();
}

main();
