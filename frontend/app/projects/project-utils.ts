import { Project } from './projects.service';

export const TIER_LABELS: Record<string, string> = {
  T1: 'Tier 1 · Mission Critical',
  T2: 'Tier 2 · Strategic',
  T3: 'Tier 3 · Operational / R&D'
};

const DAY = 24 * 3600 * 1000;

function parseDate(d?: string | null): Date | null {
  return d ? new Date(d + 'T00:00:00') : null;
}

export interface ProjectTimeline {
  start: Date | null;
  end: Date | null;
  totalDays: number | null;
  elapsedDays: number | null;
  remainingDays: number | null;
  /** 0–100, clamped; null when dates are missing. */
  elapsedPct: number | null;
  phase: 'unscheduled' | 'not-started' | 'in-progress' | 'past-due';
  totalSprints: number | null;
  currentSprint: number | null;
}

export function projectTimeline(p: Project, today = new Date()): ProjectTimeline {
  const start = parseDate(p.startDate);
  const end = parseDate(p.endDate);
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (!start || !end) {
    return { start, end, totalDays: null, elapsedDays: null, remainingDays: null, elapsedPct: null, phase: 'unscheduled', totalSprints: null, currentSprint: null };
  }
  const totalDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY));
  const elapsedDays = Math.round((t - start.getTime()) / DAY);
  const remainingDays = Math.round((end.getTime() - t) / DAY);
  const elapsedPct = Math.min(100, Math.max(0, (elapsedDays / totalDays) * 100));
  const phase = elapsedDays < 0 ? 'not-started' : remainingDays < 0 ? 'past-due' : 'in-progress';

  const sprintDays = p.methodology !== 'Kanban' && p.sprintWeeks ? p.sprintWeeks * 7 : null;
  const totalSprints = sprintDays ? Math.ceil(totalDays / sprintDays) : null;
  const currentSprint = sprintDays && phase === 'in-progress'
    ? Math.min(totalSprints!, Math.floor(elapsedDays / sprintDays) + 1)
    : null;

  return { start, end, totalDays, elapsedDays, remainingDays, elapsedPct, phase, totalSprints, currentSprint };
}

export function initials(name?: string | null): string {
  if (!name) return '?';
  return name.trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
}

export type BudgetLevel = 'none' | 'ok' | 'warning' | 'over' | 'alert';

export interface BudgetStatus {
  budget: number | null;
  spent: number;
  remaining: number | null;
  /** Spent as % of budget (can exceed 100); null without a budget. */
  pct: number | null;
  /** Spend level at which the overrun alert fires. */
  alertAt: number | null;
  /**
   * none: no budget set · ok: < 75% · warning: 75–100% ·
   * over: above budget but within the overrun threshold · alert: past the overrun threshold.
   */
  level: BudgetLevel;
}

export function budgetStatus(p: Project): BudgetStatus {
  const spent = p.spent ?? 0;
  const budget = p.budget != null && p.budget > 0 ? p.budget : null;
  if (budget == null) {
    return { budget: null, spent, remaining: null, pct: null, alertAt: null, level: 'none' };
  }
  const pct = (spent / budget) * 100;
  const alertAt = budget * (1 + (p.overrunThresholdPercent ?? 0) / 100);
  const level: BudgetLevel = spent > alertAt ? 'alert' : spent > budget ? 'over' : pct >= 75 ? 'warning' : 'ok';
  return { budget, spent, remaining: budget - spent, pct, alertAt, level };
}

/** Booked hours as a share of working hours; null when there are no working hours to compare with. */
export function loadPct(booked: number, hours: number): number | null { return hours > 0 ? Math.round(booked / hours * 100) : null; }
/** Same limits as the Capacity page: over 100% is overbooked, over 115% badly so. */
export function loadLevel(pct: number | null): 'neutral' | 'ok' | 'amber' | 'red' {
  return pct == null ? 'neutral' : pct > 115 ? 'red' : pct > 100 ? 'amber' : 'ok';
}
