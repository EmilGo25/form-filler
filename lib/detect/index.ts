'use client';

import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { DetectedField, Field } from '@/lib/types';
import { newId } from '@/lib/id';
import { hasRtl } from '@/lib/bidi';
import { renderPageToPng } from '@/lib/pdf/document';
import { detectTextLayerFields } from './text';

export { detectAcroFormFields } from './acroform';
export { mergeFields } from './merge';

function toFields(detected: DetectedField[], page: number, source: Field['source']): Field[] {
  return detected.map((d) => ({
    id: newId(),
    page,
    kind: d.kind,
    x: d.x,
    y: d.y,
    w: d.w,
    h: d.h,
    label: d.label,
    value: '',
    checked: false,
    source,
    confidence: d.confidence,
    rtl: d.label ? hasRtl(d.label) : undefined,
  }));
}

export async function detectPageDeterministic(
  doc: PDFDocumentProxy,
  pageIndex: number,
): Promise<Field[]> {
  const page = await doc.getPage(pageIndex + 1);
  return toFields(await detectTextLayerFields(page), pageIndex, 'text');
}

export async function detectPageWithModel(
  doc: PDFDocumentProxy,
  pageIndex: number,
  signal?: AbortSignal,
): Promise<Field[]> {
  const page = await doc.getPage(pageIndex + 1);
  const { dataUrl, width, height } = await renderPageToPng(page);

  // A usable text layer gives the model the exact label strings; a scanned page
  // yields nothing here and the model works from the image alone.
  const content = await page.getTextContent();
  const hint = content.items
    .map((item) => ('str' in item ? item.str : ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  const response = await fetch('/api/detect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      image: dataUrl,
      width,
      height,
      hint: isLegibleText(hint) ? hint : undefined,
    }),
    signal,
  });

  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? `Detection failed (${response.status})`);

  return toFields(payload.fields as DetectedField[], pageIndex, 'llm');
}

/**
 * Many PDFs carry a text layer with a broken custom encoding — the characters
 * extract as mojibake. Passing that to the model is worse than passing nothing.
 */
function isLegibleText(text: string): boolean {
  if (text.length < 20) return false;
  const printable = text.replace(/[^\p{L}\p{N}\p{P}\s]/gu, '').length;
  return printable / text.length > 0.9;
}

/** Runs `task` over `items` with bounded concurrency, reporting progress. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  task: (item: T, index: number) => Promise<R>,
  onProgress?: (done: number, total: number) => void,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  let done = 0;

  async function worker() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await task(items[index], index);
      onProgress?.(++done, items.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
