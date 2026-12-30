import { CapDayOff, CapItem, CapPerson, CapacitySnapshot } from './capacity.service';
import { hours } from '../../my-work/my-work-format';

/**
 * Client-side capacity analysis over a snapshot. "Booked" for a week = logged + planned for the current week
 * (logged so far plus what's left), planned for future weeks, logged for past weeks.
 */

export type Band = 'idle' | 'under' | 'optimal' | 'over' | 'critical';

export function band(pct: number): Band {
  if (pct <= 0) return 'idle';
  if (pct < 70) return 'under';
  if (pct <= 100) return 'optimal';
  if (pct <= 115) return 'over';
  return 'critical';
}

export const BAND_CLASS: Record<Band, string> = {
  idle: 'bg-slate-50 text-slate-400',
  under: 'bg-sky-50 text-sky-700',
  optimal: 'bg-emerald-50 text-emerald-700',
  over: 'bg-amber-100 text-amber-800',
  critical: 'bg-red-100 text-red-700'
};
export const BAND_LABEL: Record<Band, string> = { idle: 'Idle', under: 'Under', optimal: 'Optimal', over: 'Over', critical: 'Critical' };

export interface WeekCol { weekStart: string; index: number; past: boolean; current: boolean; }

export interface PersonLoad extends CapPerson {
  teamKey: string;
  /** Working hours per week after this person's days off. */
  capacity: number[];
  /** Day-off titles per week, e.g. ["Mon Diwali"]. */
  daysOff: string[][];
  booked: number[]; logged: number[]; planned: number[]; pct: number[];
  open: CapItem[]; remaining: number; unscheduledHours: number; unscheduled: number; unestimated: number;
  /** Max utilisation over the current + next week. */
  peakNear: number;
  /** Free hours over the current + next week (never negative). */
  freeNear: number;
}

export interface TeamLoad {
  key: string; members: PersonLoad[]; capacity: number[]; booked: number[]; logged: number[]; pct: number[];
  over: number; under: number; optimal: number;
}

export interface Risk {
  id: string; severity: 'critical' | 'warning' | 'info'; kind: string; title: string; detail: string;
  userId?: string; itemCode?: string; weekStart?: string;
}

export interface CapacityModel {
  snap: CapacitySnapshot; cols: WeekCol[]; futureCols: WeekCol[]; currentIdx: number;
  people: PersonLoad[]; teams: TeamLoad[]; items: CapItem[]; unassigned: CapItem[];
  risks: Risk[];
}

export const NO_TEAM = 'No team';

export function teamKeyOf(p: CapPerson) {
  return p.team || p.department || NO_TEAM;
}

/** Leave applies to its person; region "Global" to everyone; other regions to people whose region matches. */
export function appliesTo(d: CapDayOff, p: { userId: string | null; region: string | null }) {
  if (d.userId) return d.userId === p.userId;
  const r = (d.region ?? 'Global').toLowerCase();
  return r === 'global' || (!!p.region && r === p.region.trim().toLowerCase());
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function buildModel(snap: CapacitySnapshot, teamFilter: string): CapacityModel {
  const cols: WeekCol[] = snap.weeks.map((w, i) => ({ weekStart: w, index: i, past: i < snap.pastWeeks, current: i === snap.pastWeeks }));
  const currentIdx = snap.pastWeeks;
  const loads = new Map(snap.loads.map(l => [l.userId, l]));
  const openBy = new Map<string, CapItem[]>();
  for (const it of snap.items) if (it.assigneeId) openBy.set(it.assigneeId, [...(openBy.get(it.assigneeId) ?? []), it]);

  const allPeople: PersonLoad[] = snap.people.map(p => {
    const l = loads.get(p.userId) ?? { planned: snap.weeks.map(() => 0), logged: snap.weeks.map(() => 0), capacity: snap.weeks.map(() => snap.weeklyCapacity) };
    const capacity = l.capacity;
    const booked = cols.map((c, i) => c.past ? l.logged[i] : c.current ? l.logged[i] + l.planned[i] : l.planned[i]);
    // A week with no capacity (all days off) and work booked shows as far over.
    const pct = booked.map((b, i) => capacity[i] ? Math.round(b / capacity[i] * 100) : b > 0 ? 999 : 0);
    const daysOff = cols.map(c => {
      const end = addDaysIso(c.weekStart, 7);
      return snap.daysOff.filter(d => d.date >= c.weekStart && d.date < end && appliesTo(d, p))
        .map(d => `${DOW[parseIso(d.date).getDay()]} ${d.title}`).filter((v, i, a) => a.indexOf(v) === i);
    });
    const open = openBy.get(p.userId) ?? [];
    const near = [currentIdx, currentIdx + 1].filter(i => i < cols.length);
    return {
      ...p, teamKey: teamKeyOf(p), capacity, daysOff, booked, logged: l.logged, planned: l.planned, pct, open,
      remaining: open.reduce((s, i) => s + (i.remainingHours ?? 0), 0),
      unscheduled: open.filter(i => !i.scheduled && (i.remainingHours ?? 1) > 0).length,
      unscheduledHours: open.filter(i => !i.scheduled).reduce((s, i) => s + (i.remainingHours ?? 0), 0),
      unestimated: open.filter(i => i.estimateHours == null).length,
      peakNear: Math.max(0, ...near.map(i => pct[i])),
      freeNear: near.reduce((s, i) => s + Math.max(0, capacity[i] - booked[i]), 0)
    };
  });
  const people = teamFilter ? allPeople.filter(p => p.teamKey === teamFilter) : allPeople;
  const ids = new Set(people.map(p => p.userId));

  const teamsMap = new Map<string, PersonLoad[]>();
  for (const p of people) teamsMap.set(p.teamKey, [...(teamsMap.get(p.teamKey) ?? []), p]);
  const teams: TeamLoad[] = [...teamsMap].map(([key, members]) => {
    const capacity = cols.map((_, i) => members.reduce((s, m) => s + m.capacity[i], 0));
    const booked = cols.map((_, i) => members.reduce((s, m) => s + m.booked[i], 0));
    const logged = cols.map((_, i) => members.reduce((s, m) => s + m.logged[i], 0));
    const pct = booked.map((b, i) => capacity[i] ? Math.round(b / capacity[i] * 100) : 0);
    const bands = members.map(m => band(m.peakNear));
    return { key, members, capacity, booked, logged, pct,
      over: bands.filter(b => b === 'over' || b === 'critical').length,
      under: bands.filter(b => b === 'under' || b === 'idle').length,
      optimal: bands.filter(b => b === 'optimal').length };
  }).sort((a, b) => a.key === NO_TEAM ? 1 : b.key === NO_TEAM ? -1 : a.key.localeCompare(b.key));

  const items = snap.items.filter(i => !i.assigneeId || ids.has(i.assigneeId));
  const unassigned = items.filter(i => !i.assigneeId);
  return { snap, cols, futureCols: cols.filter(c => !c.past), currentIdx, people, teams, items, unassigned,
    risks: risks(snap, cols, currentIdx, people, items) };
}

function risks(snap: CapacitySnapshot, cols: WeekCol[], currentIdx: number, people: PersonLoad[], items: CapItem[]): Risk[] {
  const out: Risk[] = [];
  const weekName = (i: number) => i === currentIdx ? 'this week' : i === currentIdx + 1 ? 'next week' : 'week of ' + short(cols[i].weekStart);

  for (const p of people) {
    for (let i = currentIdx; i < cols.length; i++) {
      const pct = p.pct[i];
      if (pct > 100) {
        out.push({ id: `over:${p.userId}:${i}`, severity: pct > 115 ? 'critical' : 'warning', kind: 'Overallocated',
          title: p.capacity[i] ? `${p.name} is booked ${pct}% ${weekName(i)}` : `${p.name} has work booked ${weekName(i)} but is off all week`,
          detail: `${fmt(p.booked[i])} of ${fmt(p.capacity[i])}` + (p.daysOff[i].length ? ` (${p.daysOff[i].join(', ')} off)` : ''),
          userId: p.userId, weekStart: cols[i].weekStart });
      }
    }
    if (p.unscheduled > 0) out.push({ id: `unsched:${p.userId}`, severity: 'info', kind: 'Unscheduled work',
      title: `${p.name} has ${p.unscheduled} open ${p.unscheduled === 1 ? 'item' : 'items'} without a due date or estimate`,
      detail: p.unscheduledHours ? `${fmt(p.unscheduledHours)} estimated, not placed on the calendar` : 'Not counted in planned load', userId: p.userId });
  }
  for (const it of items) {
    if (it.overdue) out.push({ id: `overdue:${it.id}`, severity: it.priority <= 'P1' ? 'critical' : 'warning', kind: 'Overdue',
      title: `${it.code} is overdue`, detail: `${it.title} · due ${short(it.dueDate!)} · ${it.assigneeName ?? 'unassigned'}`, itemCode: it.code, userId: it.assigneeId ?? undefined });
    if (!it.assigneeId && it.dueDate && daysBetween(snap.today, it.dueDate) <= 14) out.push({ id: `unassigned:${it.id}`,
      severity: it.priority <= 'P1' ? 'critical' : 'warning', kind: 'Unassigned',
      title: `${it.code} is due ${short(it.dueDate)} with nobody assigned`, detail: it.title, itemCode: it.code });
    if (it.estimateHours == null && it.dueDate && !it.overdue && daysBetween(snap.today, it.dueDate) <= 14) out.push({ id: `noest:${it.id}`,
      severity: 'info', kind: 'No estimate', title: `${it.code} is due ${short(it.dueDate)} but has no estimate`, detail: it.title, itemCode: it.code });
    // Remaining work that can't fit before the due date at full capacity.
    if (it.scheduled && !it.overdue && it.remainingHours && it.dueDate) {
      const who = { userId: it.assigneeId, region: people.find(p => p.userId === it.assigneeId)?.region ?? null };
      const off = new Set(snap.daysOff.filter(d => appliesTo(d, who)).map(d => d.date));
      const workdays = countWorkdays(it.startDate && it.startDate > snap.today ? it.startDate : snap.today, it.dueDate, off);
      if (it.remainingHours > Math.max(1, workdays) * (snap.weeklyCapacity / 5)) out.push({ id: `fit:${it.id}`, severity: 'warning', kind: "Won't fit",
        title: `${it.code} needs ${fmt(it.remainingHours)} in ${workdays} working ${workdays === 1 ? 'day' : 'days'}`,
        detail: `${it.title} · ${it.assigneeName ?? 'unassigned'}`, itemCode: it.code, userId: it.assigneeId ?? undefined });
    }
  }
  const rank = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export interface Candidate {
  person: PersonLoad; free: number; projectHours: number; tagHours: number; openCount: number; score: number; reasons: string[];
}

/**
 * Ranks people for an item: free hours in the item's window (or the next two weeks), hours already logged on its
 * project and on its project's tech tags, and how many open items they carry. Transparent weights, not ML.
 */
export function candidates(m: CapacityModel, item: CapItem): Candidate[] {
  const idxs = item.perWeek.some(h => h > 0)
    ? item.perWeek.map((h, i) => h > 0 ? m.currentIdx + i : -1).filter(i => i >= 0)
    : [m.currentIdx, m.currentIdx + 1].filter(i => i < m.cols.length);
  const proj = new Map<string, number>(), tags = new Map<string, number>();
  for (const e of m.snap.projectExperience) if (e.key === item.projectId) proj.set(e.userId, (proj.get(e.userId) ?? 0) + e.hours);
  for (const e of m.snap.tagExperience) if (item.techTags.includes(e.key)) tags.set(e.userId, (tags.get(e.userId) ?? 0) + e.hours);
  const need = item.remainingHours ?? 0;
  return m.people.filter(p => p.userId !== item.assigneeId).map(p => {
    const free = idxs.reduce((s, i) => s + Math.max(0, p.capacity[i] - p.booked[i]), 0);
    const projectHours = proj.get(p.userId) ?? 0, tagHours = tags.get(p.userId) ?? 0;
    const fits = need ? Math.min(1, free / need) : Math.min(1, free / m.snap.weeklyCapacity);
    const score = Math.round(fits * 55 + Math.min(1, projectHours / 40) * 25 + Math.min(1, tagHours / 40) * 15 + Math.max(0, 5 - p.open.length));
    const reasons: string[] = [];
    reasons.push(need ? (free >= need ? `${fmt(free)} free covers the ${fmt(need)} left` : `only ${fmt(free)} free for ${fmt(need)}`) : `${fmt(free)} free`);
    if (projectHours) reasons.push(`${fmt(projectHours)} on this project`);
    if (tagHours) reasons.push(`${fmt(tagHours)} on ${item.techTags.join(', ')}`);
    reasons.push(`${p.open.length} open ${p.open.length === 1 ? 'item' : 'items'}`);
    return { person: p, free, projectHours, tagHours, openCount: p.open.length, score, reasons };
  }).sort((a, b) => b.score - a.score);
}

/** Hours as "1h 30m" (unit included). */
export function fmt(h: number) { return hours(h); }
export function short(iso: string) {
  const [y, mo, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, mo - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function daysBetween(a: string, b: string) {
  const p = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  return Math.round((p(b) - p(a)) / 86_400_000);
}
function parseIso(s: string) { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); }
function addDaysIso(s: string, n: number) {
  const d = parseIso(s); d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
/** Mon–Fri in [from, to] minus the given days off (ISO dates). */
function countWorkdays(from: string, to: string, off: Set<string> = new Set()) {
  const [y, m, d] = from.split('-').map(Number);
  const cur = new Date(y, m - 1, d);
  const [ty, tm, td] = to.split('-').map(Number);
  const end = new Date(ty, tm - 1, td);
  let n = 0;
  while (cur <= end) {
    const w = cur.getDay();
    const key = `${cur.getFullYear()}-${String(cur.getMonth() + 1).padStart(2, '0')}-${String(cur.getDate()).padStart(2, '0')}`;
    if (w !== 0 && w !== 6 && !off.has(key)) n++;
    cur.setDate(cur.getDate() + 1);
  }
  return n;
}
