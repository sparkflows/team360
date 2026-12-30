import { WorkItem } from '../work-items.service';

/** Hour cards offered for a vote (roughly doubling, like planning-poker decks). */
export const HOUR_CARDS = [1, 2, 4, 8, 16, 24, 40];

export interface Accuracy {
  sample: number;              // finished items with an estimate and logged time
  withinPct: number | null;    // % whose actual was within ±tolerance of the estimate
  medianRatio: number | null;  // median actual / estimate (1.0 = spot on, 1.3 = 30% over)
  underestimated: number;      // took longer than estimated (by more than the tolerance)
  overestimated: number;       // took less than estimated (by more than the tolerance)
  worst: { item: WorkItem; ratio: number } | null; // biggest overrun
}

/** How good past estimates were: finished items only, actual (logged) vs estimate. */
export function accuracy(items: WorkItem[], tolerance = 0.25): Accuracy {
  const done = items.filter(w => w.status === 'Done' && (w.estimateHours ?? 0) > 0 && (w.loggedHours ?? 0) > 0);
  if (!done.length) return { sample: 0, withinPct: null, medianRatio: null, underestimated: 0, overestimated: 0, worst: null };
  const ratios = done.map(w => ({ item: w, ratio: w.loggedHours! / w.estimateHours! }));
  const sorted = ratios.map(r => r.ratio).sort((a, b) => a - b);
  const n = sorted.length;
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const within = ratios.filter(r => Math.abs(r.ratio - 1) <= tolerance).length;
  const worst = ratios.reduce((a, b) => (b.ratio > a.ratio ? b : a));
  return {
    sample: n,
    withinPct: (within / n) * 100,
    medianRatio: median,
    underestimated: ratios.filter(r => r.ratio > 1 + tolerance).length,
    overestimated: ratios.filter(r => r.ratio < 1 - tolerance).length,
    worst: worst.ratio > 1 ? worst : null
  };
}

/** Open items that still need an estimate. */
export function needsEstimate(items: WorkItem[]): WorkItem[] {
  return items.filter(w => w.status !== 'Done' && !(w.estimateHours && w.estimateHours > 0));
}

/** Remaining estimated hours on open items. */
export function openEstimatedHours(items: WorkItem[]): number {
  return items.filter(w => w.status !== 'Done')
    .reduce((s, w) => s + Math.max(0, (w.estimateHours ?? 0) - (w.loggedHours ?? 0)), 0);
}

/** Card nearest to a value (for pre-selecting the median's closest card). */
export function nearestCard(h: number): number {
  return HOUR_CARDS.reduce((best, c) => (Math.abs(c - h) < Math.abs(best - h) ? c : best), HOUR_CARDS[0]);
}
