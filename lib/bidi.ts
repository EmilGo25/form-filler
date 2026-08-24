const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR_CHAR = /[A-Za-z\u00C0-\u024F]/;
const DIGIT = /[0-9\u0660-\u0669]/;

export function hasRtl(text: string): boolean {
  return RTL.test(text);
}

export type RunDirection = 'rtl' | 'ltr';

export interface VisualRun {
  dir: RunDirection;
  /** Still in logical order — see {@link visualRuns}. */
  text: string;
}

type RunKind = RunDirection | 'neutral';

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
 * Splits a logical-order string into directional runs and returns them in
 * visual order — leftmost run first — with each run's text left in logical
 * order for the caller to draw at its own x.
 *
 * The text stays logical on purpose: the glyph layer reverses RTL itself.
 * pdf-lib hands every custom-font string to fontkit, which detects the script
 * and reverses the glyphs of a right-to-left one. It decides that per *string*
 * from the first strong script it finds, so it flips a mixed value wholesale —
 * "רחוב 12" comes back with the digits as "21" — and misses one that opens in
 * Latin. Feeding it a single-script run at a time is what makes that reordering
 * trustworthy, which is why runs are handed out rather than a flattened string.
 *
 * This is a deliberately small subset of the Unicode Bidi Algorithm: it resolves
 * neutrals from their neighbours and implements no nested embedding levels. That
 * covers single-line form values — names, dates, ID numbers, mixed Hebrew/Latin
 * — which is all a form field ever holds.
 */
export function visualRuns(text: string): VisualRun[] {
  if (text === '') return [];
  if (!hasRtl(text)) return [{ dir: 'ltr', text }];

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
  // "01/02/2026" stays one LTR unit instead of three reordered fragments.
  const merged: VisualRun[] = [];
  for (const run of runs) {
    const dir = run.kind as RunDirection;
    const last = merged[merged.length - 1];
    if (last && last.dir === dir) last.text += run.text;
    else merged.push({ dir, text: run.text });
  }

  // The paragraph reads right-to-left, so the first logical run sits rightmost.
  // Mirrored punctuation is swapped in place; reversing it is the glyph layer's
  // job, and doing it before or after the reversal lands the same either way.
  return merged
    .map((run) =>
      run.dir === 'rtl'
        ? { dir: run.dir, text: [...run.text].map((c) => MIRRORED[c] ?? c).join('') }
        : run,
    )
    .reverse();
}
