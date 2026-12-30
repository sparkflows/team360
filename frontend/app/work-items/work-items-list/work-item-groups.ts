import { WORK_ITEM_PRIORITIES, WORK_ITEM_STATUSES, WorkItem, WorkItemMembership } from '../work-items.service';
import { addDays, mondayOf, todayIso } from '../../my-work/my-work-format';

/** itemId -> people working on it besides the assignee. */
export type AddedPeople = ReadonlyMap<string, WorkItemMembership[]>;
export const NO_ONE_ADDED: AddedPeople = new Map();
/** Leaves out each item's assignee, who may have been added too; recompute when assignees change. */
export function addedPeople(memberships: WorkItemMembership[], items: WorkItem[]): AddedPeople {
  const assignee = new Map(items.map(w => [w.id!, w.assigneeId]));
  const out = new Map<string, WorkItemMembership[]>();
  for (const m of memberships) {
    if (assignee.get(m.workItemId) === m.userId) continue;
    const list = out.get(m.workItemId);
    if (list) list.push(m); else out.set(m.workItemId, [m]);
  }
  return out;
}
export const MEMBERS_FAILED = "Couldn't load the people added to items, so only assignees are shown.";

export type GroupBy = '' | 'project' | 'assignee' | 'due' | 'status' | 'priority' | 'type';
export const GROUP_OPTIONS: { value: GroupBy; label: string }[] = [
  { value: 'project', label: 'Project' }, { value: 'assignee', label: 'Person' }, { value: 'due', label: 'Due date' },
  { value: 'status', label: 'Status' }, { value: 'priority', label: 'Priority' }, { value: 'type', label: 'Type' }
];
export const asGroupBy = (v: string | null): GroupBy => GROUP_OPTIONS.find(o => o.value === v)?.value ?? '';

export interface GroupHeader {
  key: string; level: 0 | 1; label: string; hint: string;
  total: number; done: number; blocked: number; overdue: number;
}
/** One table row: a group heading or a work item. id is stable, for tracking. added: shown under someone who isn't its assignee. */
export interface ListRow { id: string; group?: GroupHeader; item?: WorkItem; added?: boolean; }

interface Slot { key: string; label: string; hint: string; rank: number; }

const DUE = ['Overdue', 'Today', 'Tomorrow', 'Later this week', 'Next week', 'Later', 'No due date', 'Done'];

function dueBucket(w: WorkItem, today: string): number {
  if (w.status === 'Done') return 7;
  if (!w.dueDate) return 6;
  if (w.dueDate < today) return 0;
  if (w.dueDate === today) return 1;
  if (w.dueDate === addDays(today, 1)) return 2;
  const nextMonday = addDays(mondayOf(today), 7);
  return w.dueDate < nextMonday ? 3 : w.dueDate < addDays(nextMonday, 7) ? 4 : 5;
}

/** The groups an item is in: one, except by person, where it's under its assignee and everyone added to it. Groups are ordered by rank, then label. */
function groupsOf(w: WorkItem, by: GroupBy, today: string, added: AddedPeople, person: string): Slot[] {
  const own = groupOf(w, by, today);
  if (by !== 'assignee') return [own];
  const all = [own, ...(added.get(w.id!) ?? []).map(p => ({ key: p.userId, label: p.name || 'Unknown person', hint: '', rank: 0 }))];
  // Filtered to one person (or to unassigned): only that group.
  return person ? all.filter(s => s.key === (person === '__none' ? '-' : person)) : all;
}

function groupOf(w: WorkItem, by: GroupBy, today: string): Slot {
  switch (by) {
    case 'project': return { key: w.projectId, label: w.projectName || w.projectCode || 'Unknown project', hint: w.projectCode ?? '', rank: 0 };
    case 'assignee': return w.assigneeId
      ? { key: w.assigneeId, label: w.assigneeName || 'Unknown person', hint: '', rank: 0 }
      : { key: '-', label: 'Unassigned', hint: '', rank: 1 };
    case 'due': { const i = dueBucket(w, today); return { key: String(i), label: DUE[i], hint: '', rank: i }; }
    case 'status': { const s = w.status ?? 'To Do'; return { key: s, label: s, hint: '', rank: WORK_ITEM_STATUSES.indexOf(s) }; }
    case 'priority': {
      const i = WORK_ITEM_PRIORITIES.findIndex(p => p.value === w.priority);
      return i < 0 ? { key: '-', label: 'No priority', hint: '', rank: 9 } : { key: w.priority!, label: WORK_ITEM_PRIORITIES[i].label, hint: '', rank: i };
    }
    default: return { key: w.type, label: w.type, hint: '', rank: 0 };
  }
}

/** hint: the project code, when grouping by project. */
export interface ItemGroup { key: string; label: string; hint: string; items: WorkItem[]; }
/** Items under each person working on them (assigned or added), A-Z with Unassigned last. person limits it to that person's group. */
export function groupByPerson(items: WorkItem[], added: AddedPeople, person = ''): ItemGroup[] { return groupItems(items, 'assignee', added, person); }
/** Items under their project, A-Z. */
export function groupByProject(items: WorkItem[]): ItemGroup[] { return groupItems(items, 'project', NO_ONE_ADDED, ''); }

function groupItems(items: WorkItem[], by: 'assignee' | 'project', added: AddedPeople, person: string): ItemGroup[] {
  const groups = new Map<string, ItemGroup & { rank: number }>();
  for (const w of items) for (const g of groupsOf(w, by, '', added, person)) {
    const found = groups.get(g.key);
    if (found) found.items.push(w); else groups.set(g.key, { ...g, items: [w] });
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
}
/** Whether an item shown in this person's group is there because they were added, not because it's theirs. */
export const isAddedMember = (w: WorkItem, personKey: string) => personKey !== (w.assigneeId || '-');

/** Most urgent first: unfinished before done, then earliest due date (none last), then priority. */
function urgency(a: WorkItem, b: WorkItem): number {
  const k = (w: WorkItem) => (w.status === 'Done' ? '1' : '0') + (w.dueDate || '9999-12-31') + (w.priority ?? 'P9');
  return k(a).localeCompare(k(b)) || (a.code ?? '').localeCompare(b.code ?? '', undefined, { numeric: true });
}

/**
 * Table rows for the items, with up to two levels of headings. Collapsed groups keep only their heading. By person, an item
 * can appear more than once; person (a user id) limits that to one person's group.
 */
export function groupRows(items: WorkItem[], by: GroupBy, then: GroupBy, collapsed: ReadonlySet<string>,
                          added: AddedPeople = NO_ONE_ADDED, person = '', today = todayIso()): ListRow[] {
  if (!by) return items.map(w => ({ id: w.id!, item: w }));
  const split = (list: WorkItem[], dim: GroupBy, level: 0 | 1, prefix: string, owner = ''): ListRow[] => {
    const groups = new Map<string, { label: string; hint: string; rank: number; items: WorkItem[] }>();
    for (const w of list) for (const g of groupsOf(w, dim, today, added, person)) {
      const found = groups.get(g.key);
      if (found) found.items.push(w); else groups.set(g.key, { ...g, items: [w] });
    }
    return [...groups].sort(([, a], [, b]) => a.rank - b.rank || a.label.localeCompare(b.label)).flatMap(([k, g]) => {
      const under = dim === 'assignee' ? k : owner;   // whose items these are, when grouping by person
      const key = `${prefix}${dim}:${k}`, open = g.items.filter(w => w.status !== 'Done');
      const head: ListRow = { id: key, group: {
        key, level, label: g.label, hint: g.hint, total: g.items.length, done: g.items.length - open.length,
        blocked: open.filter(w => w.status === 'Blocked').length, overdue: open.filter(w => !!w.dueDate && w.dueDate < today).length
      } };
      if (collapsed.has(key)) return [head];
      return [head, ...(level === 0 && then && then !== by ? split(g.items, then, 1, key + '/', under)
        : [...g.items].sort(urgency).map(w => ({ id: `${key}/${w.id}`, item: w, added: !!under && under !== (w.assigneeId || '-') })))];
    });
  };
  return split(items, by, 0, '');
}
