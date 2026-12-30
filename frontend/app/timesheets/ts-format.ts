import * as F from '../my-work/my-work-format';
import { TimesheetRow } from './timesheets.service';

export * from '../my-work/my-work-format';

/** "Nov 16 – Nov 22, 2026" */
export function weekLabel(weekStart: string) {
  const s = F.parseDate(weekStart), e = F.parseDate(F.addDays(weekStart, 6));
  const o: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };
  return `${s.toLocaleDateString(undefined, o)} – ${e.toLocaleDateString(undefined, { ...o, year: 'numeric' })}`;
}

/** "MON 16" */
export function dayHead(iso: string) {
  const d = F.parseDate(iso);
  return { dow: d.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase(), day: d.getDate() };
}

/** Local date-time → "Nov 21, 10:06". */
export function stamp(dt: string | null | undefined) {
  if (!dt) return '';
  const d = new Date(dt);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ', ' + F.timeOf(dt);
}

export function csvDownload(filename: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const blob = new Blob([rows.map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function weekCsv(weekStart: string, rows: TimesheetRow[]) {
  const days = Array.from({ length: 7 }, (_, i) => F.addDays(weekStart, i));
  return [['Code', 'Title', 'Activity', 'Project', 'Classification', ...days, 'Total']]
    .concat(rows.map(r => [r.code ?? '', r.title, r.activity ?? '', r.projectName || r.projectCode || '', r.classification, ...r.days.map(String), String(r.total)]));
}
