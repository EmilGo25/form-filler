'use client';

import { useEffect, useRef } from 'react';
import type { Field } from '@/lib/types';

interface Props {
  field: Field;
  selected: boolean;
  scale: { width: number; height: number };
  onSelect: () => void;
  onChange: (patch: Partial<Field>) => void;
  onDelete: () => void;
  onDragStart: (event: React.PointerEvent, mode: 'move' | 'resize') => void;
}

const SOURCE_TINT: Record<Field['source'], string> = {
  acroform: 'border-emerald-500/70 bg-emerald-100/30',
  text: 'border-sky-500/70 bg-sky-100/30',
  llm: 'border-violet-500/70 bg-violet-100/30',
  manual: 'border-amber-500/70 bg-amber-100/30',
};

export function FieldBox({
  field,
  selected,
  scale,
  onSelect,
  onChange,
  onDelete,
  onDragStart,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const left = field.x * scale.width;
  const top = field.y * scale.height;
  const width = field.w * scale.width;
  const height = field.h * scale.height;

  useEffect(() => {
    if (selected && field.kind === 'text') inputRef.current?.focus();
  }, [selected, field.kind]);

  return (
    <div
      className={`group absolute rounded-[3px] border ${SOURCE_TINT[field.source]} ${
        selected ? 'ring-2 ring-blue-500 ring-offset-1' : 'hover:border-blue-500'
      }`}
      style={{ left, top, width, height }}
      onPointerDown={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      title={field.label}
    >
      {field.kind === 'text' ? (
        <input
          ref={inputRef}
          className="field-input h-full w-full bg-transparent px-1 text-blue-900 outline-none"
          style={{
            fontSize: Math.max(9, Math.min(height * 0.7, 20)),
            direction: field.rtl ? 'rtl' : 'ltr',
            textAlign: field.rtl ? 'right' : 'left',
          }}
          value={field.value}
          placeholder={field.label ?? ''}
          onChange={(event) => onChange({ value: event.target.value })}
        />
      ) : (
        <button
          type="button"
          className="flex h-full w-full items-center justify-center"
          onClick={() => onChange({ checked: !field.checked })}
          aria-pressed={field.checked}
          aria-label={field.label ?? 'checkbox'}
        >
          {field.checked && (
            <svg viewBox="0 0 24 24" className="h-full w-full p-[15%] text-blue-900">
              <path
                d="M4 13l5 5L20 6"
                fill="none"
                stroke="currentColor"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </button>
      )}

      <span
        role="button"
        tabIndex={-1}
        aria-label="Move field"
        onPointerDown={(event) => onDragStart(event, 'move')}
        className={`absolute -left-2 -top-2 h-4 w-4 cursor-move rounded-full border border-white bg-blue-600 ${
          selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        }`}
      />
      <span
        role="button"
        tabIndex={-1}
        aria-label="Resize field"
        onPointerDown={(event) => onDragStart(event, 'resize')}
        className={`absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize rounded-[2px] border border-white bg-blue-600 ${
          selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        }`}
      />
      {selected && (
        <button
          type="button"
          aria-label="Delete field"
          onClick={onDelete}
          className="absolute -right-2 -top-2 flex h-4 w-4 items-center justify-center rounded-full border border-white bg-rose-600 text-[10px] leading-none text-white"
        >
          ×
        </button>
      )}
    </div>
  );
}
