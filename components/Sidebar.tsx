'use client';

import type { Field } from '@/lib/types';

interface Props {
  fileName: string;
  pageCount: number;
  pageIndex: number;
  fields: Field[];
  selectedId: string | null;
  detecting: { done: number; total: number } | null;
  onSelect: (id: string) => void;
  onGoToPage: (index: number) => void;
  onDetectPage: () => void;
  onDetectAll: () => void;
  onClearDetected: () => void;
  onReset: () => void;
}

const SOURCE_LABEL: Record<Field['source'], string> = {
  acroform: 'PDF form',
  text: 'text layer',
  llm: 'detected',
  manual: 'manual',
};

export function Sidebar({
  fileName,
  pageCount,
  pageIndex,
  fields,
  selectedId,
  detecting,
  onSelect,
  onGoToPage,
  onDetectPage,
  onDetectAll,
  onClearDetected,
  onReset,
}: Props) {
  const onPage = fields.filter((f) => f.page === pageIndex);
  const filled = fields.filter((f) => (f.kind === 'checkbox' ? f.checked : f.value.trim() !== ''));

  return (
    <aside className="flex w-80 shrink-0 flex-col border-r border-slate-200 bg-white">
      <div className="border-b border-slate-200 p-4">
        <div className="truncate text-sm font-medium" title={fileName}>
          {fileName}
        </div>
        <div className="mt-1 text-xs text-slate-500">
          {pageCount} page{pageCount === 1 ? '' : 's'} · {fields.length} field
          {fields.length === 1 ? '' : 's'} · {filled.length} filled
        </div>
        <button
          type="button"
          onClick={onReset}
          className="mt-3 text-xs font-medium text-blue-700 hover:underline"
        >
          Open a different PDF
        </button>
      </div>

      <div className="space-y-2 border-b border-slate-200 p-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Detect</h2>
        <button
          type="button"
          disabled={Boolean(detecting)}
          onClick={onDetectPage}
          className="w-full rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Detect on page {pageIndex + 1}
        </button>
        <button
          type="button"
          disabled={Boolean(detecting)}
          onClick={onDetectAll}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-medium disabled:opacity-50"
        >
          Detect on all {pageCount} pages
        </button>
        {detecting && (
          <div className="pt-1">
            <div className="h-1.5 w-full overflow-hidden rounded bg-slate-200">
              <div
                className="h-full bg-blue-600 transition-all"
                style={{ width: `${(detecting.done / Math.max(detecting.total, 1)) * 100}%` }}
              />
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Analysing {detecting.done} / {detecting.total} pages…
            </p>
          </div>
        )}
        <button
          type="button"
          onClick={onClearDetected}
          className="w-full text-left text-xs text-slate-500 hover:text-slate-800"
        >
          Clear detected fields (keeps ones you added)
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        <h2 className="px-2 pb-2 pt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Fields on this page ({onPage.length})
        </h2>
        {onPage.length === 0 && (
          <p className="px-2 text-xs text-slate-500">
            None yet. Run detection, or draw one with the toolbar.
          </p>
        )}
        <ul className="space-y-1">
          {onPage.map((field) => (
            <li key={field.id}>
              <button
                type="button"
                onClick={() => onSelect(field.id)}
                className={`w-full rounded-md px-2 py-1.5 text-left text-xs ${
                  field.id === selectedId ? 'bg-blue-50 ring-1 ring-blue-300' : 'hover:bg-slate-100'
                }`}
              >
                <span className="block truncate font-medium">
                  {field.label || (field.kind === 'checkbox' ? 'Checkbox' : 'Text field')}
                </span>
                <span className="block truncate text-slate-500">
                  {SOURCE_LABEL[field.source]}
                  {field.kind === 'checkbox'
                    ? field.checked
                      ? ' · ticked'
                      : ''
                    : field.value
                      ? ` · ${field.value}`
                      : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="border-t border-slate-200 p-3">
        <label className="text-xs text-slate-500">Jump to page</label>
        <input
          type="number"
          min={1}
          max={pageCount}
          value={pageIndex + 1}
          onChange={(event) => {
            const next = Number(event.target.value) - 1;
            if (next >= 0 && next < pageCount) onGoToPage(next);
          }}
          className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1 text-sm"
        />
      </div>
    </aside>
  );
}
