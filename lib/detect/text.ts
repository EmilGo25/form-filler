'use client';

import type { PDFPageProxy } from 'pdfjs-dist';
import type { DetectedField } from '@/lib/types';
import { hasRtl } from '@/lib/bidi';
import { getPdfjs } from '@/lib/pdf/document';

const BLANK_RUN = /(_{3,}|\.{5,}|…{2,})/g;
const CHECKBOX_GLYPH = /[☐☑☒□▢◻◼❏❑⬜]/g;
const BRACKET_BOX = /\[\s{0,3}\]|\(\s{0,3}\)/g;
const LABEL_END = /[:：]\s*$/;

interface PositionedItem {
  str: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Heuristic detection over the text layer: underscore/dot-leader blanks,
 * checkbox glyphs, and labels that end in a colon with empty space after them.
 *
 * Cheap and instant, but only meaningful for PDFs that carry a real text layer
 * with a usable encoding. Scanned documents fall through to the model pass.
 */
export async function detectTextLayerFields(page: PDFPageProxy): Promise<DetectedField[]> {
  const { Util } = await getPdfjs();
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const pw = viewport.width;
  const ph = viewport.height;

  const items: PositionedItem[] = [];
  for (const raw of content.items) {
    if (!('str' in raw)) continue;
    const item = raw as { str: string; transform: number[]; width: number; height: number };
    if (!item.str) continue;

    const tx = Util.transform(viewport.transform, item.transform);
    const height = Math.abs(item.height || Math.hypot(tx[2], tx[3])) || 10;
    items.push({
      str: item.str,
      left: tx[4],
      top: tx[5] - height,
      width: item.width,
      height,
    });
  }

  const found: DetectedField[] = [];

  for (const item of items) {
    const perChar = item.str.length > 0 ? item.width / item.str.length : 0;

    for (const match of item.str.matchAll(BLANK_RUN)) {
      const start = match.index ?? 0;
      const width = perChar * match[0].length;
      if (width < 20) continue;
      found.push({
        kind: 'text',
        label: nearestLabel(items, item),
        x: (item.left + perChar * start) / pw,
        y: (item.top - item.height * 0.15) / ph,
        w: width / pw,
        h: (item.height * 1.3) / ph,
        confidence: 0.8,
      });
    }

    for (const re of [CHECKBOX_GLYPH, BRACKET_BOX]) {
      for (const match of item.str.matchAll(re)) {
        const start = match.index ?? 0;
        const size = Math.max(item.height, 10);
        found.push({
          kind: 'checkbox',
          label: labelAfter(item.str, start + match[0].length) || nearestLabel(items, item),
          x: (item.left + perChar * start) / pw,
          y: item.top / ph,
          w: size / pw,
          h: size / ph,
          confidence: 0.75,
        });
      }
    }

    if (LABEL_END.test(item.str)) {
      const gap = gapAfterLabel(items, item, pw);
      if (gap) {
        found.push({
          kind: 'text',
          label: item.str.replace(LABEL_END, '').trim(),
          x: gap.left / pw,
          y: (item.top - item.height * 0.15) / ph,
          w: gap.width / pw,
          h: (item.height * 1.3) / ph,
          confidence: 0.6,
        });
      }
    }
  }

  return found.filter((f) => f.w > 0.01 && f.h > 0.004);
}

/** Nearest text to the left (or right, for RTL) on the same line. */
function nearestLabel(items: PositionedItem[], target: PositionedItem): string | undefined {
  const rtl = hasRtl(target.str);
  const sameLine = items.filter(
    (i) => i !== target && Math.abs(i.top - target.top) < target.height * 0.6,
  );
  const candidates = rtl
    ? sameLine.filter((i) => i.left > target.left)
    : sameLine.filter((i) => i.left < target.left);
  if (!candidates.length) return undefined;
  candidates.sort((a, b) => (rtl ? a.left - b.left : b.left - a.left));
  return candidates[0].str.trim().slice(0, 80) || undefined;
}

function labelAfter(str: string, from: number): string | undefined {
  const rest = str.slice(from).trim();
  return rest ? rest.slice(0, 60) : undefined;
}

/** Empty horizontal space following a "Label:" item, where the answer goes. */
function gapAfterLabel(
  items: PositionedItem[],
  label: PositionedItem,
  pageWidth: number,
): { left: number; width: number } | null {
  const rtl = hasRtl(label.str);
  const sameLine = items.filter(
    (i) => i !== label && Math.abs(i.top - label.top) < label.height * 0.6,
  );

  if (rtl) {
    const right = label.left;
    const neighbours = sameLine.filter((i) => i.left + i.width <= right + 1);
    const nearest = neighbours.reduce(
      (max, i) => Math.max(max, i.left + i.width),
      pageWidth * 0.06,
    );
    const width = right - nearest - 2;
    return width > 40 ? { left: nearest + 2, width } : null;
  }

  const left = label.left + label.width;
  const neighbours = sameLine.filter((i) => i.left >= left - 1);
  const nearest = neighbours.reduce(
    (min, i) => Math.min(min, i.left),
    pageWidth * 0.94,
  );
  const width = nearest - left - 2;
  return width > 40 ? { left: left + 2, width } : null;
}
