import { DependencyItemRef, WorkItemDependency } from '../work-items.service';

/** An item is waiting if it isn't done and at least one of its blockers isn't done. */
export function isWaitingEdge(e: WorkItemDependency) { return e.blocker.status !== 'Done' && e.blocked.status !== 'Done'; }

/** itemId -> number of unfinished blockers (only for unfinished items). */
export function waitingCounts(edges: WorkItemDependency[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const e of edges) if (isWaitingEdge(e)) m.set(e.blocked.id, (m.get(e.blocked.id) ?? 0) + 1);
  return m;
}

/** waitingCounts, but using the latest known statuses (e.g. after a status change on the board) instead of the edge snapshot. */
export function waitingWithStatuses(edges: WorkItemDependency[], statusOf: (id: string) => string | undefined): Map<string, number> {
  return waitingCounts(edges.map(e => ({
    ...e,
    blocker: { ...e.blocker, status: (statusOf(e.blocker.id) ?? e.blocker.status) as any },
    blocked: { ...e.blocked, status: (statusOf(e.blocked.id) ?? e.blocked.status) as any }
  })));
}

export interface DepStats {
  links: number;
  waitingItems: number;          // unfinished items with ≥1 unfinished blocker
  readyItems: number;            // unfinished items whose blockers are all done
  activeBlockers: DependencyItemRef[]; // unfinished items holding up ≥1 unfinished item, most-blocking first
  blockingCount: Map<string, number>;
  longestChain: DependencyItemRef[];
}

export interface LaidOutNode { ref: DependencyItemRef; level: number; row: number; x: number; y: number; waiting: boolean; onChain: boolean; }
export interface LaidOutEdge { edge: WorkItemDependency; path: string; waiting: boolean; onChain: boolean; }
export interface Layout { nodes: LaidOutNode[]; edges: LaidOutEdge[]; width: number; height: number; }

export const NODE_W = 220, NODE_H = 66, COL_GAP = 70, ROW_GAP = 18, PAD = 16;

/**
 * Longest-path levels via Kahn's topological order (the server keeps the graph acyclic; anything left
 * unordered is placed in a final column rather than looping). Also returns, per node, its predecessor on
 * the longest path so the longest chain can be traced back.
 */
export function levels(edges: WorkItemDependency[]) {
  const refs = new Map<string, DependencyItemRef>();
  const out = new Map<string, string[]>(), indeg = new Map<string, number>();
  for (const e of edges) {
    refs.set(e.blocker.id, e.blocker); refs.set(e.blocked.id, e.blocked);
    out.set(e.blocker.id, [...(out.get(e.blocker.id) ?? []), e.blocked.id]);
    indeg.set(e.blocked.id, (indeg.get(e.blocked.id) ?? 0) + 1);
    if (!indeg.has(e.blocker.id)) indeg.set(e.blocker.id, indeg.get(e.blocker.id) ?? 0);
  }
  const level = new Map<string, number>(), prev = new Map<string, string | null>();
  const queue = [...refs.keys()].filter(id => (indeg.get(id) ?? 0) === 0).sort();
  queue.forEach(id => { level.set(id, 0); prev.set(id, null); });
  const remaining = new Map(indeg);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const n of out.get(id) ?? []) {
      if ((level.get(id)! + 1) > (level.get(n) ?? -1)) { level.set(n, level.get(id)! + 1); prev.set(n, id); }
      remaining.set(n, remaining.get(n)! - 1);
      if (remaining.get(n) === 0) queue.push(n);
    }
  }
  const maxLevel = Math.max(0, ...level.values());
  for (const id of refs.keys()) if (!order.includes(id)) { level.set(id, maxLevel + 1); prev.set(id, null); } // defensive
  return { refs, level, prev };
}

export function computeStats(edges: WorkItemDependency[]): DepStats {
  const { refs, level, prev } = levels(edges);
  const waiting = waitingCounts(edges);
  const blockingCount = new Map<string, number>();
  for (const e of edges) if (isWaitingEdge(e)) blockingCount.set(e.blocker.id, (blockingCount.get(e.blocker.id) ?? 0) + 1);
  const blockedIds = new Set(edges.map(e => e.blocked.id));
  const ready = [...blockedIds].filter(id => refs.get(id)!.status !== 'Done' && !waiting.has(id)).length;

  // Longest chain: deepest node, traced back through `prev`.
  let end: string | null = null;
  for (const [id, l] of level) if (end === null || l > level.get(end)! || (l === level.get(end) && id < end)) end = id;
  const chain: DependencyItemRef[] = [];
  for (let at = end; at; at = prev.get(at) ?? null) chain.unshift(refs.get(at)!);

  return {
    links: edges.length,
    waitingItems: waiting.size,
    readyItems: ready,
    activeBlockers: [...blockingCount.entries()].sort((a, b) => b[1] - a[1] || refs.get(a[0])!.code.localeCompare(refs.get(b[0])!.code))
      .map(([id]) => refs.get(id)!),
    blockingCount,
    longestChain: chain.length > 1 ? chain : []
  };
}

/**
 * Column per level; within a column, nodes ordered by the average row of their blockers (one barycentre pass)
 * to reduce crossings. Edges are cubic curves from the blocker's right edge to the blocked item's left edge.
 */
export function layout(edges: WorkItemDependency[], chainIds: Set<string> = new Set()): Layout {
  const { refs, level } = levels(edges);
  const waiting = waitingCounts(edges);
  const preds = new Map<string, string[]>();
  edges.forEach(e => preds.set(e.blocked.id, [...(preds.get(e.blocked.id) ?? []), e.blocker.id]));

  const columns = new Map<number, string[]>();
  [...refs.keys()].forEach(id => columns.set(level.get(id)!, [...(columns.get(level.get(id)!) ?? []), id]));
  const row = new Map<string, number>();
  [...columns.keys()].sort((a, b) => a - b).forEach(l => {
    const ids = columns.get(l)!;
    const key = (id: string) => {
      const ps = (preds.get(id) ?? []).filter(p => row.has(p));
      return ps.length ? ps.reduce((s, p) => s + row.get(p)!, 0) / ps.length : Number.MAX_SAFE_INTEGER;
    };
    ids.sort((a, b) => key(a) - key(b) || refs.get(a)!.code.localeCompare(refs.get(b)!.code));
    ids.forEach((id, i) => row.set(id, i));
  });

  const nodes: LaidOutNode[] = [...refs.values()].map(ref => {
    const l = level.get(ref.id)!, r = row.get(ref.id)!;
    return { ref, level: l, row: r, x: PAD + l * (NODE_W + COL_GAP), y: PAD + r * (NODE_H + ROW_GAP),
             waiting: waiting.has(ref.id), onChain: chainIds.has(ref.id) };
  });
  const pos = new Map(nodes.map(n => [n.ref.id, n]));
  const laidEdges: LaidOutEdge[] = edges.map(e => {
    const a = pos.get(e.blocker.id)!, b = pos.get(e.blocked.id)!;
    const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2;
    const dx = Math.max(30, (x2 - x1) / 2);
    return { edge: e, path: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
             waiting: isWaitingEdge(e), onChain: chainIds.has(e.blocker.id) && chainIds.has(e.blocked.id) };
  });
  const maxCol = Math.max(0, ...nodes.map(n => n.level));
  const maxRow = Math.max(0, ...nodes.map(n => n.row));
  return { nodes, edges: laidEdges,
           width: PAD * 2 + (maxCol + 1) * NODE_W + maxCol * COL_GAP,
           height: PAD * 2 + (maxRow + 1) * NODE_H + maxRow * ROW_GAP };
}
