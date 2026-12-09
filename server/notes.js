/**
 * The notes themselves: a small list kept in one JSON file.
 *
 * Rules:
 *  - the file lives in the app's data folder (PIFI_DATA_DIR), never in the app
 *    folder (that one is covered by PiFi's integrity hash)
 *  - every write is atomic (temp file + rename), so a power cut leaves either
 *    the old list or the new one, never half of each
 *  - the whole list must fit in ONE PiFi message (64 KiB on the wire), so it is
 *    capped at 56 KiB of JSON; past that, adding is refused with code FULL
 */
import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';

export const MAX_TEXT = 500;
export const MAX_NOTES = 300;
export const MAX_LIST_BYTES = 56 * 1024;

/** Errors carry a `code`; @pifi/sdk passes it to the phone unchanged. */
export class NotesError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function cleanText(text) {
  if (typeof text !== 'string') throw new NotesError('BAD_REQUEST', 'text must be a string');
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) throw new NotesError('BAD_REQUEST', 'text is empty');
  if (t.length > MAX_TEXT) throw new NotesError('BAD_REQUEST', `text is longer than ${MAX_TEXT} characters`);
  return t;
}

export class NotesStore {
  /** @param {string} file  @param {{ now?: () => number, log?: (m: string) => void }} [opts] */
  constructor(file, opts = {}) {
    this.file = file;
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? (() => {});
    /** @type {Array<{id: string, text: string, done: boolean, createdAt: number, updatedAt: number}>} */
    this.notes = [];
    /** Bumped on every change; pages use it to know they are up to date. */
    this.rev = 0;
    /** Changes run strictly one after another (see serial). */
    this.chain = Promise.resolve();
  }

  /**
   * Run one change at a time. Without this, two requests arriving together (two
   * phones, or a quick double tap) would both start from the same old list and
   * the second save would silently drop the first change.
   */
  serial(fn) {
    const run = this.chain.catch(() => {}).then(fn);
    this.chain = run.catch(() => {}); // a failed change must not block later ones
    return run;
  }

  async load() {
    let raw;
    try {
      raw = await readFile(this.file, 'utf8');
    } catch {
      return; // first run: no notes yet
    }
    try {
      const data = JSON.parse(raw);
      if (data?.v !== 1 || !Array.isArray(data.notes)) throw new Error('unexpected shape');
      this.notes = data.notes.filter((n) => n && typeof n.id === 'string' && typeof n.text === 'string');
      this.rev = Number(data.rev) || 0;
    } catch (err) {
      // Keep the damaged file for inspection instead of silently losing it.
      const aside = `${this.file}.corrupt-${this.now()}`;
      await rename(this.file, aside).catch(() => {});
      this.log(`notes file was unreadable (${err.message}); moved to ${aside}, starting empty`);
      this.notes = [];
    }
  }

  list() {
    return { rev: this.rev, notes: this.notes.map((n) => ({ ...n })) };
  }

  add(text) {
    return this.serial(async () => {
      const t = cleanText(text);
      if (this.notes.length >= MAX_NOTES) throw new NotesError('FULL', `at most ${MAX_NOTES} notes; clear some first`);
      const now = this.now();
      const note = { id: randomUUID(), text: t, done: false, createdAt: now, updatedAt: now };
      return this.commit([...this.notes, note], note);
    });
  }

  update(id, changes = {}) {
    return this.serial(async () => {
      const i = this.indexOf(id);
      const next = { ...this.notes[i] };
      if (changes.text !== undefined) next.text = cleanText(changes.text);
      if (changes.done !== undefined) {
        if (typeof changes.done !== 'boolean') throw new NotesError('BAD_REQUEST', 'done must be true or false');
        next.done = changes.done;
      }
      next.updatedAt = this.now();
      const notes = [...this.notes];
      notes[i] = next;
      return this.commit(notes, next);
    });
  }

  remove(id) {
    return this.serial(async () => {
      const i = this.indexOf(id);
      await this.commit(this.notes.filter((_, j) => j !== i));
      return { deleted: id };
    });
  }

  clearDone() {
    return this.serial(async () => {
      const notes = this.notes.filter((n) => !n.done);
      const cleared = this.notes.length - notes.length;
      if (cleared > 0) await this.commit(notes);
      return { cleared };
    });
  }

  // ---------------------------------------------------------------------------

  indexOf(id) {
    if (typeof id !== 'string') throw new NotesError('BAD_REQUEST', 'id must be a string');
    const i = this.notes.findIndex((n) => n.id === id);
    if (i < 0) throw new NotesError('NOT_FOUND', 'no such note (it may have been deleted on another phone)');
    return i;
  }

  /** Check the size cap, save atomically, then make the change visible. Called inside serial(). */
  async commit(notes, result) {
    const rev = this.rev + 1;
    const body = JSON.stringify({ v: 1, rev, notes });
    if (Buffer.byteLength(body) > MAX_LIST_BYTES) throw new NotesError('FULL', 'the list is full; clear some notes first');
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, body + '\n', { mode: 0o600 });
    await rename(tmp, this.file);
    this.notes = notes; // only after the file is safely written
    this.rev = rev;
    return result ?? {};
  }
}
