import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { ProjectActivityEntry } from '../projects/projects.service';
import { environment } from '../../environments/environment';
import { WorkItem } from '../work-items/work-items.service';
import { PlanRequirement } from './case-import/case-file';

const API = `${environment.apiUrl}/requirements`;

export type RequirementPriority = 'P0' | 'P1' | 'P2' | 'P3';
export type RequirementStatus = 'Draft' | 'In Review' | 'Approved' | 'Declined';

export const PRIORITIES: { value: RequirementPriority; label: string; hint: string }[] = [
  { value: 'P0', label: 'P0 · Blocker', hint: 'Must ship; blocks release' },
  { value: 'P1', label: 'P1 · High', hint: 'Needed for this release' },
  { value: 'P2', label: 'P2 · Medium', hint: 'Should have' },
  { value: 'P3', label: 'P3 · Low', hint: 'Nice to have' }
];

/** Stage transitions the backend allows, with the label for each action. */
export const STATUS_ACTIONS: Record<RequirementStatus, { to: RequirementStatus; label: string; icon: string; kind: 'primary' | 'secondary' | 'danger'; askNote?: boolean }[]> = {
  'Draft':     [{ to: 'In Review', label: 'Submit for review', icon: 'pi-send', kind: 'primary' }],
  'In Review': [{ to: 'Approved', label: 'Approve', icon: 'pi-check', kind: 'primary', askNote: true },
                { to: 'Declined', label: 'Decline', icon: 'pi-times', kind: 'danger', askNote: true },
                { to: 'Draft', label: 'Back to draft', icon: 'pi-undo', kind: 'secondary' }],
  'Approved':  [{ to: 'In Review', label: 'Reopen', icon: 'pi-replay', kind: 'secondary', askNote: true }],
  'Declined':  [{ to: 'Draft', label: 'Reopen as draft', icon: 'pi-replay', kind: 'secondary' }]
};

/** An acceptance criterion with its verification state (read-only; computed by the server). */
export interface RequirementCriterion {
  index: number;
  text: string;
  verified: boolean;
  verifiedAt: string | null;
  note: string | null;
}

export interface Requirement {
  id?: string;
  code?: string;
  projectId: string;
  projectCode?: string;
  projectName?: string;
  companyName?: string | null;
  title: string;
  description?: string | null;
  priority: RequirementPriority;
  status?: RequirementStatus;
  source?: string | null;
  targetDate?: string | null;   // yyyy-MM-dd
  acceptanceCriteria?: string[];
  /** Read-only: criteria with verification state, in order. */
  criteria?: RequirementCriterion[];
  /** Read-only: how many criteria are verified. */
  verifiedCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

/** A file attached to a requirement (metadata only; fetch the bytes with attachmentBlob). */
export interface RequirementAttachment {
  id: string;
  requirementId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  uploadedById?: string | null;
  uploadedByName?: string | null;
  createdAt: string;
}

/** Same limits as the backend (RequirementAttachmentService). */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENTS_MAX_PER_REQUIREMENT = 20;

export interface CasePlanResult {
  requirements: PlanRequirement[];
  openQuestions: string[];
  model: string; tookMs: number; inputTokens: number; outputTokens: number;
}
export interface CaseImportCreated { requirement: Requirement; workItems: WorkItem[]; }

export interface AiCaptureStatus { configured: boolean; model: string | null; provider: string | null; }

/** A requirement proposed by AI capture (not saved). */
export interface AiDraft {
  title: string;
  description: string | null;
  priority: RequirementPriority;
  source: string | null;
  targetDate: string | null;
  acceptanceCriteria: string[];
  /** Quote from the notes this came from. */
  evidence: string | null;
  /** Code of an existing requirement that may already cover it. */
  duplicateOf: string | null;
  duplicateTitle: string | null;
}

export interface AiExtraction {
  drafts: AiDraft[];
  openQuestions: string[];
  model: string;
  tookMs: number;
  inputTokens: number;
  outputTokens: number;
}

export interface RequirementComment { id: string; authorId: string | null; authorName: string | null; body: string; createdAt: string; files: RequirementAttachment[]; }

@Injectable({ providedIn: 'root' })
export class RequirementsService {
  private http = inject(HttpClient);
  /** The requirement open in the detail view; shared with its tabs. */
  readonly current = signal<Requirement | null>(null);

  /** All requirements, or one project's (UUID or code). Newest first. */
  list(projectId?: string): Promise<Requirement[]> {
    const params: Record<string, string> = projectId ? { projectId } : {};
    return firstValueFrom(this.http.get<Requirement[]>(API, { params }));
  }

  /** By UUID or code (e.g. REQ-1042). */
  get(idOrCode: string): Promise<Requirement> {
    return firstValueFrom(this.http.get<Requirement>(`${API}/${encodeURIComponent(idOrCode)}`));
  }

  create(r: Requirement): Promise<Requirement> {
    return firstValueFrom(this.http.post<Requirement>(API, r));
  }

  /** Create several at once; all or nothing. */
  createBatch(rows: Requirement[]): Promise<Requirement[]> {
    return firstValueFrom(this.http.post<Requirement[]>(`${API}/batch`, rows));
  }

  aiStatus(): Promise<AiCaptureStatus> {
    return firstValueFrom(this.http.get<AiCaptureStatus>(`${API}/ai-capture/status`));
  }

  /** Ask the backend's AI to propose draft requirements from notes. Saves nothing. */
  /** AI proposal of requirements + work items from test cases / use cases (saves nothing). */
  casePlan(text: string, projectId: string, fileName: string | null): Promise<CasePlanResult> {
    return firstValueFrom(this.http.post<CasePlanResult>(`${API}/case-import/plan`, { text, projectId, fileName }));
  }

  /** Creates the reviewed requirements and their work items in one transaction. */
  caseImport(projectId: string, status: 'Draft' | 'In Review', rows: { requirement: Requirement; workItems: WorkItem[] }[]): Promise<CaseImportCreated[]> {
    return firstValueFrom(this.http.post<CaseImportCreated[]>(`${API}/case-import`, { projectId, status, rows }));
  }

  aiExtract(text: string, projectId: string): Promise<AiExtraction> {
    return firstValueFrom(this.http.post<AiExtraction>(`${API}/ai-capture/extract`, { text, projectId }));
  }

  /** Full replacement of editable fields. The stage is not editable here; use changeStatus. */
  async update(id: string, r: Requirement): Promise<Requirement> {
    return this.store(await firstValueFrom(this.http.put<Requirement>(`${API}/${id}`, r)));
  }

  async changeStatus(id: string, status: RequirementStatus, note?: string | null): Promise<Requirement> {
    return this.store(await firstValueFrom(this.http.patch<Requirement>(`${API}/${id}/status`, { status, note: note || null })));
  }

  /**
   * Verify (or un-verify) one criterion. Sends the criterion's text too, so the server can refuse (409)
   * if the criteria were edited since this page loaded instead of ticking the wrong one.
   */
  async verifyCriterion(id: string, c: RequirementCriterion, verified: boolean, note?: string | null): Promise<Requirement> {
    return this.store(await firstValueFrom(this.http.patch<Requirement>(`${API}/${id}/criteria/verify`,
      { index: c.index, text: c.text, verified, note: note ?? null })));
  }

  async delete(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/${id}`));
    if (this.current()?.id === id) this.current.set(null);
  }

  history(id: string, limit = 200): Promise<ProjectActivityEntry[]> {
    return firstValueFrom(this.http.get<ProjectActivityEntry[]>(`${API}/${id}/activity`, { params: { limit } }));
  }

  // ---------- comments ----------

  /** Oldest first. */
  comments(id: string): Promise<RequirementComment[]> {
    return firstValueFrom(this.http.get<RequirementComment[]>(`${API}/${encodeURIComponent(id)}/comments`));
  }

  addComment(id: string, body: string, files: File[] = []): Promise<RequirementComment> {
    if (files.length) {
      const form = new FormData();
      form.append('body', body);
      files.forEach(f => form.append('files', f, f.name));
      return firstValueFrom(this.http.post<RequirementComment>(`${API}/${encodeURIComponent(id)}/comments`, form));
    }
    return firstValueFrom(this.http.post<RequirementComment>(`${API}/${encodeURIComponent(id)}/comments`, { body }));
  }

  async deleteComment(id: string, commentId: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/${encodeURIComponent(id)}/comments/${encodeURIComponent(commentId)}`));
  }

  // ---------- attachments ----------

  attachments(id: string): Promise<RequirementAttachment[]> {
    return firstValueFrom(this.http.get<RequirementAttachment[]>(`${API}/${encodeURIComponent(id)}/attachments`));
  }

  /** Uploads all files in one request; the server stores all or none. */
  uploadAttachments(id: string, files: File[]): Promise<RequirementAttachment[]> {
    const form = new FormData();
    files.forEach(f => form.append('files', f, f.name));
    return firstValueFrom(this.http.post<RequirementAttachment[]>(`${API}/${encodeURIComponent(id)}/attachments`, form));
  }

  /** The file's bytes. Fetched with the session token, so use an object URL rather than linking to the API. */
  attachmentBlob(id: string, attachmentId: string): Promise<Blob> {
    return firstValueFrom(this.http.get(`${API}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`, { responseType: 'blob' }));
  }

  async deleteAttachment(id: string, attachmentId: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`));
  }

  private store(r: Requirement): Requirement {
    if (this.current()?.id === r.id) this.current.set(r);
    return r;
  }
}
