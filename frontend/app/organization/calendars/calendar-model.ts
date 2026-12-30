import { CalendarEvent, WorkingCalendar } from './calendars.service';

// ---------- whole-day dates (yyyy-MM-dd, no timezone) ----------
export const day = (s: string | null | undefined) => (s ?? '').slice(0, 10);
export function parse(d: string) { const [y, m, dd] = d.split('-').map(Number); return new Date(y, m - 1, dd); }
export function iso(d: Date) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
export function addDays(d: string, n: number) { const x = parse(d); x.setDate(x.getDate() + n); return iso(x); }
export function diffDays(a: string, b: string) { return Math.round((parse(b).getTime() - parse(a).getTime()) / 86_400_000); }
export function isWeekend(d: string) { const w = parse(d).getDay(); return w === 0 || w === 6; }
export function todayIso() { return iso(new Date()); }
export function eachDay(from: string, to: string) { const out: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out; }
export function fmt(d: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) { return parse(d).toLocaleDateString(undefined, opts); }

export const start = (e: CalendarEvent) => day(e.startDate);
export const end = (e: CalendarEvent) => day(e.endDate) || day(e.startDate);
export const covers = (e: CalendarEvent, d: string) => start(e) <= d && d <= end(e);
export const workingDaysIn = (e: CalendarEvent) => eachDay(start(e), end(e)).filter(d => !isWeekend(d)).length;

/** "Now", "Tomorrow", "In 12 days", "Ended 3 days ago". */
export function when(e: CalendarEvent, today = todayIso()) {
  if (covers(e, today)) return 'Now';
  const n = diffDays(today, start(e));
  if (n === 1) return 'Tomorrow';
  if (n > 1) return `In ${n} days`;
  const ago = diffDays(end(e), today);
  return ago === 1 ? 'Ended yesterday' : `Ended ${ago} days ago`;
}

// ---------- working-hours overlap across calendars ----------
/** The working-calendar form stores short codes; map them to IANA zones so DST is handled. */
const ZONES: Record<string, string> = { UTC: 'UTC', GMT: 'UTC', EST: 'America/New_York', IST: 'Asia/Kolkata' };

/** Minutes to add to local time to get UTC on a given date in a zone. */
function offsetMinutes(zone: string, date: Date) {
  const tz = ZONES[zone] ?? zone;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(date).reduce((m, p) => (m[p.type] = p.value, m), {} as Record<string, string>);
    const asUtc = Date.UTC(+parts['year'], +parts['month'] - 1, +parts['day'], +parts['hour'] % 24, +parts['minute']);
    return Math.round((date.getTime() - asUtc) / 60000);
  } catch {
    return 0;   // unknown zone: treat as UTC
  }
}

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + (m || 0); };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface Window { calendar: WorkingCalendar; startUtc: number; endUtc: number; }
export interface Overlap { date: string; windows: Window[]; overlapStart: number | null; overlapEnd: number | null; hours: number; shortest: number; }

/** Each calendar's working window on `date` in UTC minutes, and where they all overlap. */
export function overlapOn(calendars: WorkingCalendar[], date: string): Overlap {
  const d = parse(date), noon = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 12));
  const windows: Window[] = [];
  for (const c of calendars) {
    const wd = c.workingDays?.[WEEKDAYS[d.getDay()]];
    if (!wd?.active || !wd.start || !wd.end) continue;
    const off = offsetMinutes(c.timezone, noon);
    windows.push({ calendar: c, startUtc: toMin(wd.start) + off, endUtc: toMin(wd.end) + off });
  }
  if (!windows.length) return { date, windows, overlapStart: null, overlapEnd: null, hours: 0, shortest: 0 };
  const s = Math.max(...windows.map(w => w.startUtc)), e = Math.min(...windows.map(w => w.endUtc));
  const shortest = Math.min(...windows.map(w => w.endUtc - w.startUtc)) / 60;
  return { date, windows, overlapStart: e > s ? s : null, overlapEnd: e > s ? e : null, hours: Math.max(0, e - s) / 60, shortest };
}

export function hhmm(mins: number) {
  const m = ((mins % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
