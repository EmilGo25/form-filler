'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Field, FieldKind, PageInfo } from '@/lib/types';
import { newId } from '@/lib/id';
import { hasRtl } from '@/lib/bidi';
import { getAllPageInfo, loadDocument } from '@/lib/pdf/document';
import {
  detectAcroFormFields,
  detectPageDeterministic,
  detectPageWithModel,
  mapWithConcurrency,
  mergeFields,
} from '@/lib/detect';
import { downloadPdf, exportFilledPdf } from '@/lib/export';
import {
  clearSession,
  computeDocId,
  listSessions,
  loadSession,
  saveDocument,
  saveState,
  type SessionSummary,
} from '@/lib/session';
import { Dropzone } from '@/components/Dropzone';
import { PageView, type Tool } from '@/components/PageView';
import { Sidebar } from '@/components/Sidebar';

const DETECT_CONCURRENCY = 4;

export default function Home() {
  const [fileName, setFileName] = useState('');
  const [docId, setDocId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [buffer, setBuffer] = useState<ArrayBuffer | null>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [fields, setFields] = useState<Field[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [tool, setTool] = useState<Tool>('select');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [opening, setOpening] = useState(false);
  const [detecting, setDetecting] = useState<{ done: number; total: number } | null>(null);
  const [status, setStatus] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [exporting, setExporting] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(900);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setAvailable(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [doc]);

  const page = pages[pageIndex];
  const pageWidth = useMemo(() => {
    const fit = Math.max(320, Math.min(available - 48, 1100));
    return Math.round(fit * zoom);
  }, [available, zoom]);

  const refreshSessions = useCallback(() => {
    listSessions().then(setSessions).catch(() => setSessions([]));
  }, []);

  useEffect(() => {
    refreshSessions();
  }, [refreshSessions]);

  const openFile = useCallback(async (file: File) => {
    setOpening(true);
    setStatus(null);
    try {
      const data = await file.arrayBuffer();
      const id = await computeDocId(data);
      const loaded = await loadDocument(data);
      const info = await getAllPageInfo(loaded);

      setBuffer(data);
      setDoc(loaded);
      setPages(info);
      setFileName(file.name);
      setDocId(id);
      setSelectedId(null);

      // This exact PDF may already have a session — restoring it costs nothing
      // and avoids re-running (and re-paying for) detection.
      const saved = await loadSession(id);
      if (saved && saved.fields.length > 0) {
        setFields(saved.fields);
        setPageIndex(Math.min(saved.pageIndex, info.length - 1));
        setSavedAt(Date.now());
        setStatus({
          tone: 'info',
          text: `Restored your saved session: ${saved.fields.length} field${saved.fields.length === 1 ? '' : 's'}, ${countFilled(saved.fields)} filled.`,
        });
        return;
      }

      setPageIndex(0);
      await saveDocument(id, file.name, data);

      // Deterministic passes run immediately: they are free and instant.
      const acro = await detectAcroFormFields(loaded);
      let initial = acro;
      if (acro.length === 0) {
        const perPage = await Promise.all(
          info.map((p) => detectPageDeterministic(loaded, p.index)),
        );
        initial = mergeFields([], perPage.flat());
      }
      setFields(initial);

      setStatus(
        initial.length > 0
          ? {
              tone: 'info',
              text: `Found ${initial.length} field${initial.length === 1 ? '' : 's'} without needing the model. Run detection for anything it missed.`,
            }
          : {
              tone: 'info',
              text: 'No form fields or text-layer blanks here — this looks scanned. Run detection to find the blanks.',
            },
      );
    } catch (error) {
      setStatus({ tone: 'error', text: describe(error) });
    } finally {
      setOpening(false);
    }
  }, []);

  const resumeSession = useCallback(async (id: string) => {
    setOpening(true);
    setStatus(null);
    try {
      const saved = await loadSession(id);
      if (!saved) throw new Error('That saved session could not be read.');

      const loaded = await loadDocument(saved.bytes);
      const info = await getAllPageInfo(loaded);

      setBuffer(saved.bytes);
      setDoc(loaded);
      setPages(info);
      setFileName(saved.fileName);
      setDocId(saved.docId);
      setFields(saved.fields);
      setPageIndex(Math.min(saved.pageIndex, info.length - 1));
      setSelectedId(null);
      setSavedAt(Date.now());
    } catch (error) {
      setStatus({ tone: 'error', text: describe(error) });
    } finally {
      setOpening(false);
    }
  }, []);

  const discardSession = useCallback(
    async (id: string) => {
      await clearSession(id);
      refreshSessions();
    },
    [refreshSessions],
  );

  const runDetection = useCallback(
    async (indices: number[]) => {
      if (!doc) return;
      setDetecting({ done: 0, total: indices.length });
      setStatus(null);
      let failures = 0;
      let firstError = '';

      try {
        const results = await mapWithConcurrency(
          indices,
          DETECT_CONCURRENCY,
          async (index) => {
            try {
              return await detectPageWithModel(doc, index);
            } catch (error) {
              failures++;
              firstError ||= describe(error);
              return [] as Field[];
            }
          },
          (done, total) => setDetecting({ done, total }),
        );

        const found = results.flat();
        setFields((current) => mergeFields(current, found));

        if (failures === indices.length) {
          setStatus({ tone: 'error', text: firstError });
        } else {
          setStatus({
            tone: failures ? 'error' : 'info',
            text: failures
              ? `Added ${found.length} field(s); ${failures} page(s) failed — ${firstError}`
              : `Added ${found.length} field${found.length === 1 ? '' : 's'} across ${indices.length} page${indices.length === 1 ? '' : 's'}.`,
          });
        }
      } finally {
        setDetecting(null);
      }
    },
    [doc],
  );

  const updateField = useCallback((id: string, patch: Partial<Field>) => {
    setFields((current) =>
      current.map((field) => {
        if (field.id !== id) return field;
        const next = { ...field, ...patch };
        // A field the user drew has no language yet; take it from what they type
        // so the editor and the exported PDF align the value the same way.
        if (patch.value !== undefined && !next.label) next.rtl = hasRtl(patch.value);
        return next;
      }),
    );
  }, []);

  const deleteField = useCallback((id: string) => {
    setFields((current) => current.filter((f) => f.id !== id));
    setSelectedId((current) => (current === id ? null : current));
  }, []);

  const createField = useCallback(
    (kind: FieldKind, rect: { x: number; y: number; w: number; h: number }) => {
      const field: Field = {
        id: newId(),
        page: pageIndex,
        kind,
        ...rect,
        value: '',
        checked: false,
        source: 'manual',
      };
      setFields((current) => [...current, field]);
      setSelectedId(field.id);
      setTool('select');
    },
    [pageIndex],
  );

  const handleExport = useCallback(async () => {
    if (!buffer) return;
    setExporting(true);
    try {
      const bytes = await exportFilledPdf(buffer, fields);
      downloadPdf(bytes, fileName.replace(/\.pdf$/i, '') + '-filled.pdf');
      setStatus({ tone: 'info', text: 'Exported filled PDF.' });
    } catch (error) {
      setStatus({ tone: 'error', text: describe(error) });
    } finally {
      setExporting(false);
    }
  }, [buffer, fields, fileName]);

  // Mirror every edit into IndexedDB, debounced so a burst of typing writes once.
  useEffect(() => {
    if (!docId || !doc) return;
    const handle = window.setTimeout(() => {
      saveState({
        docId,
        fileName,
        pageCount: pages.length,
        fields,
        pageIndex,
        updatedAt: Date.now(),
      })
        .then(() => setSavedAt(Date.now()))
        .catch(() => setStatus({ tone: 'error', text: 'Could not save your progress locally.' }));
    }, 600);
    return () => window.clearTimeout(handle);
  }, [doc, docId, fields, fileName, pageIndex, pages.length]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      if ((event.key === 'Delete' || event.key === 'Backspace') && selectedId) {
        event.preventDefault();
        deleteField(selectedId);
      }
      if (event.key === 'Escape') setTool('select');
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteField, selectedId]);

  if (!doc || !page) {
    return (
      <>
        <Dropzone
          onFile={openFile}
          busy={opening}
          sessions={sessions}
          onResume={resumeSession}
          onDiscard={discardSession}
        />
        {status?.tone === 'error' && (
          <p className="fixed inset-x-0 bottom-6 mx-auto w-fit rounded-md bg-rose-600 px-4 py-2 text-sm text-white">
            {status.text}
          </p>
        )}
      </>
    );
  }

  const pageFields = fields.filter((f) => f.page === pageIndex);

  return (
    <div className="flex h-screen">
      <Sidebar
        fileName={fileName}
        pageCount={pages.length}
        pageIndex={pageIndex}
        fields={fields}
        selectedId={selectedId}
        detecting={detecting}
        onSelect={setSelectedId}
        onGoToPage={setPageIndex}
        onDetectPage={() => runDetection([pageIndex])}
        onDetectAll={() => runDetection(pages.map((p) => p.index))}
        onClearDetected={() =>
          setFields((current) => current.filter((f) => f.source === 'manual'))
        }
        onReset={() => {
          // The session stays on disk; it is offered back on the import screen.
          refreshSessions();
          setDoc(null);
          setBuffer(null);
          setFields([]);
          setPages([]);
          setDocId(null);
          setSavedAt(null);
        }}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-2">
          <ToolButton active={tool === 'select'} onClick={() => setTool('select')}>
            Select
          </ToolButton>
          <ToolButton active={tool === 'text'} onClick={() => setTool('text')}>
            + Text field
          </ToolButton>
          <ToolButton active={tool === 'checkbox'} onClick={() => setTool('checkbox')}>
            + Checkbox
          </ToolButton>

          <div className="mx-2 h-5 w-px bg-slate-200" />

          <button
            type="button"
            className="rounded-md px-2 py-1 text-sm hover:bg-slate-100"
            onClick={() => setPageIndex((index) => Math.max(0, index - 1))}
            disabled={pageIndex === 0}
          >
            ‹
          </button>
          <span className="text-sm tabular-nums text-slate-600">
            {pageIndex + 1} / {pages.length}
          </span>
          <button
            type="button"
            className="rounded-md px-2 py-1 text-sm hover:bg-slate-100"
            onClick={() => setPageIndex((index) => Math.min(pages.length - 1, index + 1))}
            disabled={pageIndex === pages.length - 1}
          >
            ›
          </button>

          <div className="mx-2 h-5 w-px bg-slate-200" />

          <button
            type="button"
            className="rounded-md px-2 py-1 text-sm hover:bg-slate-100"
            onClick={() => setZoom((z) => Math.max(0.5, z - 0.15))}
          >
            −
          </button>
          <span className="w-12 text-center text-sm tabular-nums text-slate-600">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="rounded-md px-2 py-1 text-sm hover:bg-slate-100"
            onClick={() => setZoom((z) => Math.min(3, z + 0.15))}
          >
            +
          </button>

          <div className="ml-auto flex items-center gap-3">
            {savedAt && (
              <span className="text-xs text-slate-400" title="Your progress is saved in this browser">
                Saved
              </span>
            )}
            {status && (
              <span
                className={`max-w-md truncate text-xs ${
                  status.tone === 'error' ? 'text-rose-600' : 'text-slate-500'
                }`}
                title={status.text}
              >
                {status.text}
              </span>
            )}
            <button
              type="button"
              onClick={handleExport}
              disabled={exporting}
              className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {exporting ? 'Exporting…' : 'Export filled PDF'}
            </button>
          </div>
        </header>

        <div ref={viewportRef} className="min-h-0 flex-1 overflow-auto bg-slate-100 p-6">
          <div className="mx-auto w-fit">
            <PageView
              doc={doc}
              page={page}
              width={pageWidth}
              tool={tool}
              fields={pageFields}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onUpdate={updateField}
              onDelete={deleteField}
              onCreate={createField}
            />
          </div>
        </div>
      </main>
    </div>
  );
}

function ToolButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md px-2.5 py-1.5 text-sm font-medium ${
        active ? 'bg-slate-900 text-white' : 'hover:bg-slate-100'
      }`}
    >
      {children}
    </button>
  );
}

function countFilled(fields: Field[]): number {
  return fields.filter((f) => (f.kind === 'checkbox' ? f.checked : f.value.trim() !== '')).length;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
