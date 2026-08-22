'use client';

import { useRef, useState } from 'react';
import type { SessionSummary } from '@/lib/session';
import { describeAge } from '@/lib/session';

interface Props {
  onFile: (file: File) => void;
  busy?: boolean;
  sessions: SessionSummary[];
  onResume: (docId: string) => void;
  onDiscard: (docId: string) => void;
}

export function Dropzone({ onFile, busy, sessions, onResume, onDiscard }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  function accept(files: FileList | null) {
    const file = files?.[0];
    if (file && file.type === 'application/pdf') onFile(file);
  }

  return (
    <div className="grid min-h-screen place-items-center p-8">
      <div className="w-full max-w-xl">
        <h1 className="text-2xl font-semibold tracking-tight">Form Filler</h1>
        <p className="mt-2 text-sm text-slate-600">
          Import a PDF, let it find the blanks, fill them in, and export a filled copy.
        </p>

        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setOver(false);
            accept(event.dataTransfer.files);
          }}
          className={`mt-6 flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed px-6 py-16 transition ${
            over ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-white hover:border-slate-400'
          } ${busy ? 'opacity-60' : ''}`}
        >
          <span className="text-base font-medium">
            {busy ? 'Opening…' : 'Drop a PDF here, or click to choose'}
          </span>
          <span className="text-xs text-slate-500">PDF only, processed in your browser</span>
        </button>

        <input
          ref={inputRef}
          type="file"
          accept="application/pdf"
          className="hidden"
          onChange={(event) => accept(event.target.files)}
        />

        {sessions.length > 0 && (
          <section className="mt-8">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Continue where you left off
            </h2>
            <ul className="mt-2 divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
              {sessions.map((session) => (
                <li key={session.docId} className="flex items-center gap-3 px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => onResume(session.docId)}
                    disabled={busy}
                    className="min-w-0 flex-1 text-left disabled:opacity-60"
                  >
                    <span className="block truncate text-sm font-medium">{session.fileName}</span>
                    <span className="block text-xs text-slate-500">
                      {session.filledCount} of {session.fieldCount} field
                      {session.fieldCount === 1 ? '' : 's'} filled · {session.pageCount} page
                      {session.pageCount === 1 ? '' : 's'} · saved {describeAge(session.updatedAt)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDiscard(session.docId)}
                    className="shrink-0 rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-100 hover:text-rose-600"
                    aria-label={`Delete saved session for ${session.fileName}`}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-slate-500">
              Saved in this browser as you work. Re-opening the same PDF restores it automatically.
            </p>
          </section>
        )}
      </div>
    </div>
  );
}
