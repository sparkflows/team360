import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { ProjectActivityEntry } from '../projects/projects.service';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/work-items`;

export type WorkItemStatus = 'To Do' | 'In Progress' | 'In Review' | 'Blocked' | 'Done';
export type WorkItemPriority = 'P0' | 'P1' | 'P2' | 'P3';

export const WORK_ITEM_STATUSES: WorkItemStatus[] = ['To Do', 'In Progress', 'In Review', 'Blocked', 'Done'];
export const WORK_ITEM_PRIORITIES: { value: WorkItemPriority; label: string }[] = [
  { value: 'P0', label: 'P0 · Blocker' }, { value: 'P1', label: 'P1 · High' },
  { value: 'P2', label: 'P2 · Medium' }, { value: 'P3', label: 'P3 · Low' }
];

export interface WorkItem {
  id?: string;
  code?: string;
  projectId: string;
  projectCode?: string;
  projectName?: string;
  requirementId?: string | null;
  requirementCode?: string | null;
  title: string;
  description?: string | null;
  type: string;
  status?: WorkItemStatus;
  priority?: WorkItemPriority;
  assigneeId?: string | null;
  /** Built-in general activity (meetings, training…): open to everyone, can't be edited here. */
  general?: boolean | null;
  /** Read-only: resolved by the server from assigneeId. */
  assigneeName?: string | null;
  estimateHours?: number | null;
  loggedHours?: number | null;
  /** Read-only here: set through the project milestones API. */
  milestoneId?: string | null;
  /** Read-only: set when a bug is logged on a build. */
  reporterName?: string | null;
  foundInBuildId?: string | null;
  startDate?: string | null;   // yyyy-MM-dd, optional planned start
  dueDate?: string | null;     // yyyy-MM-dd
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string | null;
}

export interface WorkItemComment {
  id: string; workItemId: string; authorId: string | null; authorName: string | null; body: string; createdAt: string;
  files: WorkItemAttachment[];
}
/** Someone on a work item's team: role Assignee | Member | Logged time (logged without joining). */
export interface WorkItemPerson {
  userId: string; name: string; role: 'Assignee' | 'Member' | 'Logged time'; hours: number; lastLogged: string | null;
  addedByName: string | null; addedAt: string | null;
}
/** Someone added to an item besides its assignee. */
export interface WorkItemMembership { workItemId: string; userId: string; name: string; }
export interface WorkItemTeam { workItemId: string; code: string; meMember: boolean; meAssignee: boolean; totalHours: number; people: WorkItemPerson[]; }

export interface WorkItemTimeEntry {
  id: string; workItemId: string; userId: string | null; userName: string | null; date: string; hours: number; note: string | null; createdAt: string;
  activityId: string | null; activityName: string | null;
}

/** One end of a dependency, summarised by the server (may be in another project). */
export interface DependencyItemRef {
  id: string; code: string; title: string; status: WorkItemStatus; priority?: string; type?: string;
  projectId: string; projectCode?: string; assigneeName?: string | null; dueDate?: string | null;
}
/** "blocker must be done before blocked". */
export interface WorkItemDependency {
  id: string; blocker: DependencyItemRef; blocked: DependencyItemRef; createdByName?: string | null; createdAt?: string;
}

/** Planning poker: the caller's view of a round. Others' hours are null until revealed. */
export interface EstimateVote { voterId: string; voterName: string | null; hours: number | null; mine: boolean; updatedAt: string; }
export interface EstimationRound {
  workItemId: string; code: string; currentEstimate: number | null; revealed: boolean; voteCount: number;
  votes: EstimateVote[]; myVote: number | null;
  stats: { min: number; max: number; median: number; mean: number; spreadPct: number } | null;
  accepted: { hours: number; at: string; byName: string | null } | null;
}
export interface EstimationSummary { workItemId: string; votes: number; revealed: boolean; acceptedHours: number | null; }

export interface WorkItemOptions { types: string[]; statuses: WorkItemStatus[]; }

/** A file on a work item (metadata only; fetch the bytes with attachmentBlob). */
export interface WorkItemAttachment {
  id: string; workItemId: string; fileName: string; contentType: string; sizeBytes: number;
  uploadedById: string | null; uploadedByName: string | null; createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class WorkItemsService {
  private http = inject(HttpClient);

  /** All work items, or narrowed to a project / requirement (UUID or code). Newest first. */
  list(filter: { projectId?: string; requirementId?: string } = {}): Promise<WorkItem[]> {
    const params: Record<string, string> = {};
    if (filter.projectId) params['projectId'] = filter.projectId;
    if (filter.requirementId) params['requirementId'] = filter.requirementId;
    return firstValueFrom(this.http.get<WorkItem[]>(API, { params }));
  }

  options(): Promise<WorkItemOptions> {
    return firstValueFrom(this.http.get<WorkItemOptions>(`${API}/options`));
  }

  create(w: WorkItem): Promise<WorkItem> {
    return firstValueFrom(this.http.post<WorkItem>(API, w));
  }

  /** Several new items at once, all-or-nothing (errors name the row: "Row 3: …"). */
  createBatch(items: WorkItem[]): Promise<WorkItem[]> {
    return firstValueFrom(this.http.post<WorkItem[]>(`${API}/batch`, { items }));
  }

  /** Full replacement of editable fields. */
  update(id: string, w: WorkItem): Promise<WorkItem> {
    return firstValueFrom(this.http.put<WorkItem>(`${API}/${id}`, w));
  }

  changeStatus(id: string, status: WorkItemStatus): Promise<WorkItem> {
    return firstValueFrom(this.http.patch<WorkItem>(`${API}/${id}/status`, { status }));
  }

  delete(id: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/${id}`));
  }

  /**
   * Same changes for many items, all-or-nothing. Only keys present in `changes` are applied:
   * assigneeId (null = unassign), status, priority, dueDate (null = clear).
   */
  bulkUpdate(ids: string[], changes: Partial<Pick<WorkItem, 'assigneeId' | 'status' | 'priority' | 'dueDate'>>):
      Promise<{ updated: number; unchanged: number; items: WorkItem[] }> {
    return firstValueFrom(this.http.post<{ updated: number; unchanged: number; items: WorkItem[] }>(`${API}/bulk`, { ids, changes }));
  }

  // ---------- planning poker ----------

  estimationSummary(): Promise<EstimationSummary[]> {
    return firstValueFrom(this.http.get<EstimationSummary[]>(`${API}/estimation/summary`));
  }
  estimation(id: string): Promise<EstimationRound> {
    return firstValueFrom(this.http.get<EstimationRound>(`${API}/${id}/estimation`));
  }
  vote(id: string, hours: number): Promise<EstimationRound> {
    return firstValueFrom(this.http.put<EstimationRound>(`${API}/${id}/estimation/vote`, { hours }));
  }
  retractVote(id: string): Promise<EstimationRound> {
    return firstValueFrom(this.http.delete<EstimationRound>(`${API}/${id}/estimation/vote`));
  }
  reveal(id: string): Promise<EstimationRound> {
    return firstValueFrom(this.http.post<EstimationRound>(`${API}/${id}/estimation/reveal`, {}));
  }
  revote(id: string): Promise<EstimationRound> {
    return firstValueFrom(this.http.post<EstimationRound>(`${API}/${id}/estimation/reset`, {}));
  }
  acceptEstimate(id: string, hours: number): Promise<EstimationRound> {
    return firstValueFrom(this.http.post<EstimationRound>(`${API}/${id}/estimation/accept`, { hours }));
  }

  // ---------- dependencies ----------

  /** All blocking links, or those touching a project's items (either end). */
  dependencies(projectId?: string): Promise<WorkItemDependency[]> {
    const params: Record<string, string> = projectId ? { projectId } : {};
    return firstValueFrom(this.http.get<WorkItemDependency[]>(`${API}/dependencies`, { params }));
  }

  itemDependencies(id: string): Promise<{ blockedBy: WorkItemDependency[]; blocks: WorkItemDependency[] }> {
    return firstValueFrom(this.http.get<{ blockedBy: WorkItemDependency[]; blocks: WorkItemDependency[] }>(`${API}/${id}/dependencies`));
  }

  /** Server refuses self-links, duplicates and cycles (400 with a readable message). */
  addDependency(blockerId: string, blockedId: string): Promise<WorkItemDependency> {
    return firstValueFrom(this.http.post<WorkItemDependency>(`${API}/dependencies`, { blockerId, blockedId }));
  }

  removeDependency(dependencyId: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/dependencies/${dependencyId}`));
  }

  /** By UUID or code (e.g. WI-1042). */
  get(idOrCode: string): Promise<WorkItem> {
    return firstValueFrom(this.http.get<WorkItem>(`${API}/${encodeURIComponent(idOrCode)}`));
  }

  activity(id: string, limit = 200): Promise<ProjectActivityEntry[]> {
    return firstValueFrom(this.http.get<ProjectActivityEntry[]>(`${API}/${id}/activity`, { params: { limit } }));
  }

  comments(id: string): Promise<WorkItemComment[]> {
    return firstValueFrom(this.http.get<WorkItemComment[]>(`${API}/${id}/comments`));
  }

  addComment(id: string, body: string, files: File[] = []): Promise<WorkItemComment> {
    if (files.length) {
      const form = new FormData();
      form.append('body', body);
      files.forEach(f => form.append('files', f, f.name));
      return firstValueFrom(this.http.post<WorkItemComment>(`${API}/${id}/comments`, form));
    }
    return firstValueFrom(this.http.post<WorkItemComment>(`${API}/${id}/comments`, { body }));
  }

  deleteComment(id: string, commentId: string): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/${id}/comments/${commentId}`));
  }

  /** Who has been added to which item, across all items. */
  memberships(): Promise<WorkItemMembership[]> { return firstValueFrom(this.http.get<WorkItemMembership[]>(`${API}/members`)); }
  /** Who's working on it (assignee, members, anyone who logged time) with their hours. */
  team(id: string): Promise<WorkItemTeam> { return firstValueFrom(this.http.get<WorkItemTeam>(`${API}/${id}/members`)); }
  /** Adds someone (no userId = me, i.e. Join). */
  addMember(id: string, userId?: string): Promise<WorkItemTeam> { return firstValueFrom(this.http.post<WorkItemTeam>(`${API}/${id}/members`, userId ? { userId } : {})); }
  removeMember(id: string, userId: string): Promise<WorkItemTeam> { return firstValueFrom(this.http.delete<WorkItemTeam>(`${API}/${id}/members/${userId}`)); }

  // ---------- attachments (same methods as RequirementsService: see AttachmentStore) ----------

  attachments(id: string): Promise<WorkItemAttachment[]> {
    return firstValueFrom(this.http.get<WorkItemAttachment[]>(`${API}/${encodeURIComponent(id)}/attachments`));
  }
  /** Uploads all files in one request; the server stores all or none. */
  uploadAttachments(id: string, files: File[]): Promise<WorkItemAttachment[]> {
    const form = new FormData();
    files.forEach(f => form.append('files', f, f.name));
    return firstValueFrom(this.http.post<WorkItemAttachment[]>(`${API}/${encodeURIComponent(id)}/attachments`, form));
  }
  attachmentBlob(id: string, attachmentId: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${API}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`, { responseType: 'blob' }));
  }
  async deleteAttachment(id: string, attachmentId: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`));
  }

  timeEntries(id: string): Promise<WorkItemTimeEntry[]> {
    return firstValueFrom(this.http.get<WorkItemTimeEntry[]>(`${API}/${id}/time-entries`));
  }

  /** Returns the updated work item (loggedHours increased). */
  logTime(id: string, entry: { date: string; hours: number; note?: string | null; activityId?: string | null }): Promise<WorkItem> {
    return firstValueFrom(this.http.post<WorkItem>(`${API}/${id}/time-entries`, entry));
  }

  /** Corrects an entry's hours and note (its date and work item can't change). Returns the updated work item. */
  updateTimeEntry(id: string, entryId: string, entry: { hours: number; note?: string | null; activityId?: string | null }): Promise<WorkItem> {
    return firstValueFrom(this.http.put<WorkItem>(`${API}/${id}/time-entries/${entryId}`, entry));
  }

  /** Returns the updated work item (loggedHours reduced). */
  deleteTimeEntry(id: string, entryId: string): Promise<WorkItem> {
    return firstValueFrom(this.http.delete<WorkItem>(`${API}/${id}/time-entries/${entryId}`));
  }
}
