import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { WorkItemAttachment, WorkItemPriority, WorkItemStatus } from '../work-items.service';

const API = `${environment.apiUrl}/builds`;

export type BuildStatus = 'Testing' | 'Passed' | 'Rejected';
export const BUILD_STATUSES: BuildStatus[] = ['Testing', 'Passed', 'Rejected'];

/** A build handed to QA. */
export interface Build {
  id: string; projectId: string; projectCode: string | null; projectName: string | null;
  version: string; environment: string | null; sourceRef: string | null; notes: string | null; status: BuildStatus;
  createdByName: string | null; createdAt: string; bugs: number; openBugs: number;
}
export interface BuildInput { version: string; environment: string; sourceRef: string; notes: string; }

/** A bug found in a build: a work item, summarised. */
export interface BuildBug {
  id: string; code: string; title: string; status: WorkItemStatus; priority: WorkItemPriority;
  assigneeId: string | null; assigneeName: string | null; reporterName: string | null; createdAt: string;
  description: string | null; attachments: WorkItemAttachment[];
}

@Injectable({ providedIn: 'root' })
export class BuildsService {
  private http = inject(HttpClient);

  /** Newest first. */
  list(): Promise<Build[]> { return firstValueFrom(this.http.get<Build[]>(API)); }
  get(id: string): Promise<Build> { return firstValueFrom(this.http.get<Build>(`${API}/${encodeURIComponent(id)}`)); }
  create(b: BuildInput & { projectId: string }): Promise<Build> { return firstValueFrom(this.http.post<Build>(API, b)); }
  /** Only the keys given are changed. */
  update(id: string, changes: Partial<BuildInput & { status: BuildStatus }>): Promise<Build> {
    return firstValueFrom(this.http.patch<Build>(`${API}/${encodeURIComponent(id)}`, changes));
  }
  /** Its bugs are kept, without the link. */
  /** withBugs: deletes its bugs too; otherwise they stay as work items. */
  async delete(id: string, withBugs: boolean): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/${encodeURIComponent(id)}`, { params: { withBugs } }));
  }

  /** In the order they were logged. */
  bugs(id: string): Promise<BuildBug[]> { return firstValueFrom(this.http.get<BuildBug[]>(`${API}/${encodeURIComponent(id)}/bugs`)); }

  /** The bug and its files are saved together or not at all. */
  addBug(id: string, bug: { title: string; description: string; priority: WorkItemPriority; files: File[] }): Promise<BuildBug> {
    const form = new FormData();
    form.append('title', bug.title);
    form.append('description', bug.description);
    form.append('priority', bug.priority);
    bug.files.forEach(f => form.append('files', f, f.name));
    return firstValueFrom(this.http.post<BuildBug>(`${API}/${encodeURIComponent(id)}/bugs`, form));
  }
}
