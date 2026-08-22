'use client';

import type { Field } from '@/lib/types';

/**
 * Auto-save for the editing session, one saved session per uploaded document.
 *
 * Filling a long form is many minutes of work, so the document and every field
 * edit are mirrored into IndexedDB and offered back later. Sessions are keyed by
 * a hash of the file's bytes, so re-opening a PDF you filled before restores
 * that PDF's fields — and working on a second document never overwrites the
 * first. Renaming the file does not lose its session; editing it starts a new one.
 *
 * The bytes live in a separate store from the field state: bytes are written
 * once on import, state is rewritten on every edit, and we don't want to push
 * megabytes through that hot path.
 *
 * IndexedDB rather than localStorage because the documents are far past the
 * ~5 MB localStorage ceiling.
 */

const DB_NAME = 'form-filler';
const DB_VERSION = 1;
const FILE_STORE = 'document';
const STATE_STORE = 'state';

/** How many documents to keep before evicting the least recently touched. */
const MAX_SESSIONS = 5;

export interface SessionState {
  docId: string;
  fileName: string;
  pageCount: number;
  fields: Field[];
  pageIndex: number;
  updatedAt: number;
}

export interface SessionSummary {
  docId: string;
  fileName: string;
  pageCount: number;
  fieldCount: number;
  filledCount: number;
  updatedAt: number;
}

/**
 * Identity of an uploaded document: a hash of its contents, so the same file
 * resolves to the same session whatever it has been renamed to.
 */
export async function computeDocId(bytes: ArrayBuffer): Promise<string> {
  if (typeof crypto?.subtle?.digest === 'function') {
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest).slice(0, 16)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Non-secure contexts have no WebCrypto; size alone is a weak but workable key.
  return `len-${bytes.byteLength}`;
}

function supported(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FILE_STORE)) db.createObjectStore(FILE_STORE);
      if (!db.objectStoreNames.contains(STATE_STORE)) db.createObjectStore(STATE_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function run<T>(
  store: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(store, mode);
        const request = action(transaction.objectStore(store));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        transaction.oncomplete = () => db.close();
      }),
  );
}

export async function saveDocument(
  docId: string,
  fileName: string,
  bytes: ArrayBuffer,
): Promise<void> {
  if (!supported()) return;
  await run(FILE_STORE, 'readwrite', (store) =>
    store.put({ docId, fileName, bytes, savedAt: Date.now() }, docId),
  );
  await prune();
}

export async function saveState(state: SessionState): Promise<void> {
  if (!supported()) return;
  await run(STATE_STORE, 'readwrite', (store) => store.put(state, state.docId));
}

function toSummary(state: SessionState): SessionSummary {
  return {
    docId: state.docId,
    fileName: state.fileName,
    pageCount: state.pageCount,
    fieldCount: state.fields.length,
    filledCount: state.fields.filter((f) =>
      f.kind === 'checkbox' ? f.checked : f.value.trim() !== '',
    ).length,
    updatedAt: state.updatedAt,
  };
}

/** Cheap read for the resume list — does not touch the stored PDF bytes. */
export async function listSessions(): Promise<SessionSummary[]> {
  if (!supported()) return [];
  try {
    const states = await run<SessionState[]>(STATE_STORE, 'readonly', (store) => store.getAll());
    return states
      .filter((state) => state?.fields?.length !== undefined)
      .map(toSummary)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function loadSession(docId: string): Promise<{
  docId: string;
  fileName: string;
  bytes: ArrayBuffer;
  fields: Field[];
  pageIndex: number;
} | null> {
  if (!supported()) return null;
  try {
    const [file, state] = await Promise.all([
      run<{ fileName: string; bytes: ArrayBuffer } | undefined>(FILE_STORE, 'readonly', (store) =>
        store.get(docId),
      ),
      run<SessionState | undefined>(STATE_STORE, 'readonly', (store) => store.get(docId)),
    ]);
    if (!file?.bytes) return null;
    return {
      docId,
      fileName: state?.fileName || file.fileName,
      bytes: file.bytes,
      fields: state?.fields ?? [],
      pageIndex: state?.pageIndex ?? 0,
    };
  } catch {
    return null;
  }
}

export async function clearSession(docId: string): Promise<void> {
  if (!supported()) return;
  await Promise.all([
    run(FILE_STORE, 'readwrite', (store) => store.delete(docId)),
    run(STATE_STORE, 'readwrite', (store) => store.delete(docId)),
  ]);
}

/** Keeps storage bounded — documents are megabytes each. */
async function prune(): Promise<void> {
  const sessions = await listSessions();
  for (const stale of sessions.slice(MAX_SESSIONS)) {
    await clearSession(stale.docId);
  }
}

export function describeAge(timestamp: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
