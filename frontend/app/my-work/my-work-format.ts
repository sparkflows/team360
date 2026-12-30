import { HttpErrorResponse } from '@angular/common/http';

/** Small display helpers shared by the My Work tabs. Dates are yyyy-MM-dd strings in local time. */

export const PRIORITY_LABEL: Record<string, string> = { P0: 'P0 Blocker', P1: 'P1 High', P2: 'P2 Medium', P3: 'P3 Low' };

export function priorityClass(p: string | null | undefined) {
  return p === 'P0' ? 'bg-red-50 text-red-700 border-red-200'
    : p === 'P1' ? 'bg-orange-50 text-orange-700 border-orange-200'
    : p === 'P2' ? 'bg-amber-50 text-amber-700 border-amber-200'
    : 'bg-slate-50 text-slate-600 border-slate-200';
}

export function statusClass(s: string | null | undefined) {
  return s === 'In Progress' ? 'text-indigo-700 bg-indigo-50 border-indigo-200'
    : s === 'In Review' ? 'text-violet-700 bg-violet-50 border-violet-200'
    : s === 'Blocked' ? 'text-red-700 bg-red-50 border-red-200'
    : s === 'Done' ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
    : 'text-slate-600 bg-slate-50 border-slate-200';
}

/**
 * Any amount of time as hours and minutes: "8h", "1h 30m", "45m", "2h 05m" (0 → "0h"). Used everywhere time is shown.
 */
export function hours(h: number | null | undefined) {
  const v = h ?? 0;
  const total = Math.round(Math.abs(v) * 60), sign = v < 0 && total ? '-' : '';
  if (!total) return '0h';
  const hh = Math.floor(total / 60), mm = total % 60;
  if (!hh) return `${sign}${mm}m`;
  return mm ? `${sign}${hh.toLocaleString('en-US')}h ${String(mm).padStart(2, '0')}m` : `${sign}${hh.toLocaleString('en-US')}h`;
}

export function parseDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isoDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function todayIso() {
  return isoDate(new Date());
}

export function addDays(iso: string, n: number) {
  const d = parseDate(iso);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}

/** Monday of the week containing the date. */
export function mondayOf(iso: string) {
  const d = parseDate(iso);
  return addDays(iso, -((d.getDay() + 6) % 7));
}

export function daysBetween(fromIso: string, toIso: string) {
  return Math.round((parseDate(toIso).getTime() - parseDate(fromIso).getTime()) / 86_400_000);
}

/** "Overdue 2d", "Due today", "Due tomorrow", "Due Mon, Nov 24". */
export function dueLabel(due: string | null | undefined, today = todayIso()): string | null {
  if (!due) return null;
  const days = daysBetween(today, due);
  if (days < 0) return `Overdue ${-days}d`;
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return 'Due ' + shortDate(due);
}

export function dueClass(due: string | null | undefined, today = todayIso()) {
  if (!due) return 'text-slate-400';
  const days = daysBetween(today, due);
  return days < 0 ? 'text-red-600' : days <= 1 ? 'text-orange-600' : 'text-slate-500';
}

export function shortDate(iso: string) {
  return parseDate(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function longDate(iso: string) {
  return parseDate(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

/** Time of an ISO local date-time ("2026-11-21T09:14:00"). */
export function timeOf(dt: string | null | undefined) {
  if (!dt) return '';
  return new Date(dt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function errorMessage(err: unknown, fallback = 'Something went wrong.') {
  const e = err as HttpErrorResponse;
  if (e?.status === 401) return 'Your session isn\'t recognised. Sign in again.';
  if (e?.status === 0) return 'Can\'t reach the server.';
  return e?.error?.message || fallback;
}
