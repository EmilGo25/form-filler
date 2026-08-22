import type { Field, FieldSource } from '@/lib/types';

const PRIORITY: Record<FieldSource, number> = {
  manual: 3,
  acroform: 2,
  text: 1,
  llm: 0,
};

function overlapRatio(a: Field, b: Field): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const intersection = ix * iy;
  if (intersection === 0) return 0;
  // Relative to the smaller box, so a small checkbox inside a large detected
  // row still counts as a duplicate.
  return intersection / Math.min(a.w * a.h, b.w * b.h);
}

function beats(candidate: Field, incumbent: Field): boolean {
  const byPriority = PRIORITY[candidate.source] - PRIORITY[incumbent.source];
  if (byPriority !== 0) return byPriority > 0;
  return (candidate.confidence ?? 0) > (incumbent.confidence ?? 0);
}

/**
 * Collapses overlapping detections from different passes into one field each,
 * keeping the most trustworthy source. Fields the user typed into are never
 * dropped — losing entered data to a re-detect would be worse than a duplicate.
 */
export function mergeFields(existing: Field[], incoming: Field[], threshold = 0.45): Field[] {
  const result = [...existing];

  for (const candidate of incoming) {
    const conflictIndex = result.findIndex(
      (f) =>
        f.page === candidate.page &&
        f.kind === candidate.kind &&
        overlapRatio(f, candidate) > threshold,
    );

    if (conflictIndex === -1) {
      result.push(candidate);
      continue;
    }

    const incumbent = result[conflictIndex];
    const hasUserInput = incumbent.value.trim() !== '' || incumbent.checked;
    if (!hasUserInput && beats(candidate, incumbent)) {
      result[conflictIndex] = { ...candidate, id: incumbent.id };
    } else if (!incumbent.label && candidate.label) {
      result[conflictIndex] = { ...incumbent, label: candidate.label };
    }
  }

  return result;
}
