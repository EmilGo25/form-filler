'use client';

import { PDFDocument, PDFFont, StandardFonts, degrees, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import type { Field } from '@/lib/types';
import { hasRtl, visualRuns } from '@/lib/bidi';

const FONT_URL = '/fonts/NotoSansHebrew.ttf';
const PADDING = 2;
const MIN_SIZE = 4;
const INK = rgb(0.06, 0.09, 0.16);

export interface ExportOptions {
  /** Draw a light box behind each filled field, useful for proofreading. */
  showBoxes?: boolean;
}

/**
 * Bakes the entered values into a copy of the original PDF.
 *
 * Fields that came from an existing AcroForm are set through the form and then
 * flattened, so they keep the document's own layout. Everything else — the
 * detected and manually placed overlays — is drawn directly onto the page.
 */
export async function exportFilledPdf(
  original: ArrayBuffer,
  fields: Field[],
  options: ExportOptions = {},
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(original, { ignoreEncryption: true });
  pdf.registerFontkit(fontkit);

  const font = await embedFont(pdf);
  const unicode = font.custom;

  const filled = fields.filter((f) => (f.kind === 'checkbox' ? f.checked : f.value.trim() !== ''));

  const drawn = fillAcroFormFields(pdf, filled, font.font);
  const remaining = filled.filter((f) => !drawn.has(f.id));

  const pages = pdf.getPages();
  for (const field of remaining) {
    const page = pages[field.page];
    if (!page) continue;

    const { width: mediaW, height: mediaH } = page.getSize();
    const rotation = normaliseRotation(page.getRotation().angle);
    const box = displayBox(mediaW, mediaH, rotation);

    const rect = {
      x: field.x * box.width,
      y: field.y * box.height,
      w: field.w * box.width,
      h: field.h * box.height,
    };

    if (options.showBoxes) {
      const corners = [
        [rect.x, rect.y],
        [rect.x + rect.w, rect.y],
        [rect.x + rect.w, rect.y + rect.h],
        [rect.x, rect.y + rect.h],
      ].map(([dx, dy]) => toUserSpace(dx, dy, mediaW, mediaH, rotation));
      for (let i = 0; i < corners.length; i++) {
        const a = corners[i];
        const b = corners[(i + 1) % corners.length];
        page.drawLine({
          start: a,
          end: b,
          thickness: 0.5,
          color: rgb(0.55, 0.65, 0.85),
          opacity: 0.8,
        });
      }
    }

    if (field.kind === 'checkbox') {
      drawCheckMark(page, rect, mediaW, mediaH, rotation);
    } else {
      drawValue(page, field, rect, font.font, unicode, mediaW, mediaH, rotation);
    }
  }

  return pdf.save();
}

async function embedFont(pdf: PDFDocument): Promise<{ font: PDFFont; custom: boolean }> {
  try {
    const response = await fetch(FONT_URL);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = await response.arrayBuffer();
    return { font: await pdf.embedFont(bytes, { subset: true }), custom: true };
  } catch {
    // The Unicode font is an optional build artifact; without it we can still
    // export, but only Latin-1 text survives.
    return { font: await pdf.embedFont(StandardFonts.Helvetica), custom: false };
  }
}

function fillAcroFormFields(pdf: PDFDocument, fields: Field[], font: PDFFont): Set<string> {
  const handled = new Set<string>();
  const withNames = fields.filter((f) => f.acroName);
  if (withNames.length === 0) return handled;

  let form;
  try {
    form = pdf.getForm();
  } catch {
    return handled;
  }

  for (const field of withNames) {
    try {
      if (field.kind === 'checkbox') {
        form.getCheckBox(field.acroName!).check();
      } else {
        const target = form.getTextField(field.acroName!);
        if (hasRtl(field.value)) {
          // pdf-lib writes an appearance stream as a single run, leaving the
          // glyph layer to order the whole value at once — the one thing it gets
          // wrong. Empty the widget and let it be drawn as an overlay instead.
          target.setText('');
          target.updateAppearances(font);
          continue;
        }
        target.setText(field.value);
        target.updateAppearances(font);
      }
      handled.add(field.id);
    } catch {
      // Name missing or of an unexpected type — fall through to drawing it.
    }
  }

  try {
    form.updateFieldAppearances(font);
    form.flatten();
  } catch {
    handled.clear();
  }

  return handled;
}

type Rect = { x: number; y: number; w: number; h: number };
type Page = ReturnType<PDFDocument['getPages']>[number];

function drawValue(
  page: Page,
  field: Field,
  rect: Rect,
  font: PDFFont,
  unicode: boolean,
  mediaW: number,
  mediaH: number,
  rotation: number,
) {
  const raw = unicode ? field.value : stripNonLatin(field.value);
  const lines = raw.split('\n').filter((line, index, all) => line !== '' || all.length === 1);
  if (lines.length === 0) return;

  const lineHeight = rect.h / lines.length;
  const maxWidth = rect.w - PADDING * 2;
  let size = Math.max(MIN_SIZE, Math.min(lineHeight * 0.74, 18));

  const widthOf = (text: string, at: number) => {
    try {
      return font.widthOfTextAtSize(text, at);
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  };

  // Measured a run at a time, because that is how the line gets drawn.
  const lineWidth = (line: string, at: number) =>
    visualRuns(line).reduce((total, run) => total + widthOf(run.text, at), 0);

  while (size > MIN_SIZE && lines.some((line) => lineWidth(line, size) > maxWidth)) {
    size -= 0.5;
  }

  lines.forEach((line, index) => {
    const rtl = field.rtl ?? hasRtl(line);
    // A run the font cannot measure is one it cannot encode either, so it will
    // not draw — give it no advance rather than a non-finite one.
    const runs = visualRuns(line).map((run) => {
      const width = widthOf(run.text, size);
      return { text: run.text, width: Number.isFinite(width) ? width : 0 };
    });
    const textWidth = Math.min(
      runs.reduce((total, run) => total + run.width, 0),
      maxWidth,
    );

    // Centre the text in its line slot: half the cap height above the middle.
    const slotMiddle = rect.y + lineHeight * (index + 0.5);
    const baselineY = slotMiddle + size * 0.35;

    // Runs arrive leftmost first, so they are laid out along +x from the start
    // of the line whichever direction the line as a whole reads in.
    let cursor = rtl
      ? rect.x + rect.w - PADDING - textWidth
      : rect.x + PADDING;

    for (const run of runs) {
      const origin = toUserSpace(cursor, baselineY, mediaW, mediaH, rotation);
      try {
        page.drawText(run.text, {
          x: origin.x,
          y: origin.y,
          size,
          font,
          color: INK,
          rotate: degrees(rotation),
        });
      } catch {
        // A glyph the font cannot encode — skip this run rather than fail the
        // whole export.
      }
      cursor += run.width;
    }
  });
}

function drawCheckMark(
  page: Page,
  rect: Rect,
  mediaW: number,
  mediaH: number,
  rotation: number,
) {
  // Drawn as strokes rather than a "✓" glyph, so it never depends on the font.
  const inset = Math.min(rect.w, rect.h) * 0.2;
  const left = rect.x + inset;
  const right = rect.x + rect.w - inset;
  const top = rect.y + inset;
  const bottom = rect.y + rect.h - inset;
  const midX = left + (right - left) * 0.38;

  const thickness = Math.max(0.9, Math.min(rect.w, rect.h) * 0.12);
  const stroke = { thickness, color: INK };

  const a = toUserSpace(left, bottom - (bottom - top) * 0.35, mediaW, mediaH, rotation);
  const b = toUserSpace(midX, bottom, mediaW, mediaH, rotation);
  const c = toUserSpace(right, top, mediaW, mediaH, rotation);

  page.drawLine({ start: a, end: b, ...stroke });
  page.drawLine({ start: b, end: c, ...stroke });
}

function normaliseRotation(angle: number): number {
  return ((Math.round(angle / 90) * 90) % 360 + 360) % 360;
}

/** Size of the page as displayed, i.e. with /Rotate applied. */
function displayBox(mediaW: number, mediaH: number, rotation: number) {
  return rotation === 90 || rotation === 270
    ? { width: mediaH, height: mediaW }
    : { width: mediaW, height: mediaH };
}

/**
 * Maps a point in display space (top-left origin, y down, rotation applied)
 * to PDF user space (bottom-left origin, y up, unrotated).
 */
function toUserSpace(
  dx: number,
  dy: number,
  mediaW: number,
  mediaH: number,
  rotation: number,
): { x: number; y: number } {
  switch (rotation) {
    case 90:
      return { x: dy, y: dx };
    case 180:
      return { x: mediaW - dx, y: dy };
    case 270:
      return { x: mediaW - dy, y: mediaH - dx };
    default:
      return { x: dx, y: mediaH - dy };
  }
}

function stripNonLatin(text: string): string {
  return [...text].map((ch) => (ch.charCodeAt(0) <= 0xff ? ch : '?')).join('');
}

export function downloadPdf(bytes: Uint8Array, filename: string) {
  const copy = new Uint8Array(bytes);
  const url = URL.createObjectURL(new Blob([copy], { type: 'application/pdf' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
