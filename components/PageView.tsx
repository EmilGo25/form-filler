'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { Field, FieldKind, PageInfo } from '@/lib/types';
import { renderPageToCanvas } from '@/lib/pdf/document';
import { FieldBox } from './FieldBox';

export type Tool = 'select' | 'text' | 'checkbox';

interface Props {
  doc: PDFDocumentProxy;
  page: PageInfo;
  width: number;
  tool: Tool;
  fields: Field[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onUpdate: (id: string, patch: Partial<Field>) => void;
  onDelete: (id: string) => void;
  onCreate: (kind: FieldKind, rect: { x: number; y: number; w: number; h: number }) => void;
}

interface DragState {
  id: string;
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  origin: Pick<Field, 'x' | 'y' | 'w' | 'h'>;
}

const MIN_W = 0.008;
const MIN_H = 0.004;

export function PageView({
  doc,
  page,
  width,
  tool,
  fields,
  selectedId,
  onSelect,
  onUpdate,
  onDelete,
  onCreate,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const taskRef = useRef<RenderTask | null>(null);
  const [rendering, setRendering] = useState(true);
  const [draft, setDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  // Mirrors `draft` so pointerup can read it without a state updater — updater
  // functions must stay pure, and React invokes them twice in development.
  const draftRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const draftStart = useRef<{ x: number; y: number } | null>(null);

  const height = (page.height / page.width) * width;
  const scale = { width, height };

  useEffect(() => {
    let cancelled = false;
    setRendering(true);

    (async () => {
      const pdfPage = await doc.getPage(page.index + 1);
      if (cancelled || !canvasRef.current) return;

      taskRef.current?.cancel();
      const task = renderPageToCanvas(pdfPage, canvasRef.current, width);
      taskRef.current = task;
      await task.promise;
      if (!cancelled) setRendering(false);
    })().catch((error: unknown) => {
      // A cancelled render is the expected outcome of switching pages fast.
      if ((error as { name?: string })?.name !== 'RenderingCancelledException') {
        setRendering(false);
      }
    });

    return () => {
      cancelled = true;
      taskRef.current?.cancel();
    };
  }, [doc, page.index, width]);

  const toFraction = useCallback(
    (event: { clientX: number; clientY: number }) => {
      const rect = containerRef.current!.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left) / rect.width,
        y: (event.clientY - rect.top) / rect.height,
      };
    },
    [],
  );

  const startFieldDrag = useCallback(
    (event: React.PointerEvent, mode: 'move' | 'resize', field: Field) => {
      event.preventDefault();
      event.stopPropagation();
      const point = toFraction(event);
      dragRef.current = {
        id: field.id,
        mode,
        startX: point.x,
        startY: point.y,
        origin: { x: field.x, y: field.y, w: field.w, h: field.h },
      };
      onSelect(field.id);
    },
    [onSelect, toFraction],
  );

  useEffect(() => {
    function handleMove(event: PointerEvent) {
      const drag = dragRef.current;
      if (drag) {
        const point = toFraction(event);
        const dx = point.x - drag.startX;
        const dy = point.y - drag.startY;
        if (drag.mode === 'move') {
          onUpdate(drag.id, {
            x: clamp(drag.origin.x + dx, 0, 1 - drag.origin.w),
            y: clamp(drag.origin.y + dy, 0, 1 - drag.origin.h),
          });
        } else {
          onUpdate(drag.id, {
            w: clamp(drag.origin.w + dx, MIN_W, 1 - drag.origin.x),
            h: clamp(drag.origin.h + dy, MIN_H, 1 - drag.origin.y),
          });
        }
        return;
      }

      if (draftStart.current) {
        const point = toFraction(event);
        const start = draftStart.current;
        const next = {
          x: Math.min(start.x, point.x),
          y: Math.min(start.y, point.y),
          w: Math.abs(point.x - start.x),
          h: Math.abs(point.y - start.y),
        };
        draftRef.current = next;
        setDraft(next);
      }
    }

    function handleUp() {
      dragRef.current = null;
      if (!draftStart.current) return;

      draftStart.current = null;
      const rect = draftRef.current;
      draftRef.current = null;
      setDraft(null);

      if (rect && rect.w > MIN_W && rect.h > MIN_H) {
        onCreate(tool === 'checkbox' ? 'checkbox' : 'text', rect);
      }
    }

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [onCreate, onUpdate, toFraction, tool]);

  function handleBackgroundPointerDown(event: React.PointerEvent) {
    if (tool === 'select') {
      onSelect(null);
      return;
    }
    event.preventDefault();
    const point = toFraction(event);
    draftStart.current = point;
    draftRef.current = { x: point.x, y: point.y, w: 0, h: 0 };
    setDraft(draftRef.current);
  }

  return (
    <div
      ref={containerRef}
      className="relative bg-white shadow-lg ring-1 ring-black/10"
      style={{ width, height, cursor: tool === 'select' ? 'default' : 'crosshair' }}
      onPointerDown={handleBackgroundPointerDown}
    >
      <canvas ref={canvasRef} className="block" />
      {rendering && (
        <div className="absolute inset-0 grid place-items-center bg-white/70 text-sm text-slate-500">
          Rendering page {page.index + 1}…
        </div>
      )}

      {fields.map((field) => (
        <FieldBox
          key={field.id}
          field={field}
          selected={field.id === selectedId}
          scale={scale}
          onSelect={() => onSelect(field.id)}
          onChange={(patch) => onUpdate(field.id, patch)}
          onDelete={() => onDelete(field.id)}
          onDragStart={(event, mode) => startFieldDrag(event, mode, field)}
        />
      ))}

      {draft && (
        <div
          className="pointer-events-none absolute rounded-[3px] border-2 border-dashed border-blue-500 bg-blue-500/10"
          style={{
            left: draft.x * width,
            top: draft.y * height,
            width: draft.w * width,
            height: draft.h * height,
          }}
        />
      )}
    </div>
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
