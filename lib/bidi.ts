const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR_CHAR = /[A-Za-z\u00C0-\u024F]/;
const DIGIT = /[0-9\u0660-\u0669]/;

export function hasRtl(text: string): boolean {
  return RTL.test(text);
}

type RunKind = 'rtl' | 'ltr' | 'neutral';

function classify(ch: string): RunKind {
  if (RTL_CHAR.test(ch)) return 'rtl';
  if (LTR_CHAR.test(ch) || DIGIT.test(ch)) return 'ltr';
  return 'neutral';
}

const MIRRORED: Record<string, string> = {
  '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{',
  '<': '>', '>': '<', '«': '»', '»': '«',
};

/**
 * Reorders a logical-order string into visual order for renderers that draw
 * glyphs strictly left-to-right (pdf-lib does).
 *
 * This is a deliberately small subset of the Unicode Bidi Algorithm: it splits
 * the line into directional runs, keeps LTR runs (Latin, digits) intact, and
 * reverses the run order when the paragraph direction is RTL. That covers
 * single-line form values — names, dates, ID numbers, mixed Hebrew/Latin — which
 * is all a form field ever holds. It does not implement nested embedding levels.
 */
export function toVisualOrder(text: string): string {
  if (!hasRtl(text)) return text;

  const runs: { kind: RunKind; text: string }[] = [];
  for (const ch of text) {
    const kind = classify(ch);
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) last.text += ch;
    else runs.push({ kind, text: ch });
  }

  // Neutral runs (spaces, punctuation) adopt the direction of their neighbours;
  // when they sit between opposite directions they take the paragraph's.
  for (let i = 0; i < runs.length; i++) {
    if (runs[i].kind !== 'neutral') continue;
    const prev = runs[i - 1]?.kind;
    const next = runs[i + 1]?.kind;
    runs[i].kind = prev && prev === next ? prev : 'rtl';
  }

  // Merge neighbours that resolved to the same direction, so a run like
  // "01/02/2026" stays one LTR unit instead of three reversed fragments.
  const merged: { kind: RunKind; text: string }[] = [];
  for (const run of runs) {
    const last = merged[merged.length - 1];
    if (last && last.kind === run.kind) last.text += run.text;
    else merged.push({ ...run });
  }

  const out: string[] = [];
  for (const run of merged) {
    if (run.kind === 'rtl') {
      out.unshift(
        [...run.text].reverse().map((c) => MIRRORED[c] ?? c).join(''),
      );
    } else {
      out.unshift(run.text);
    }
  }
  return out.join('');
}
