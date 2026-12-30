import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { MarkdownViewComponent } from '../../../components/markdown/markdown-view.component';
import { ReqAttachmentsComponent } from '../../attachments/req-attachments.component';
import { ReqCommentsComponent } from '../../comments/req-comments.component';
import { PRIORITIES, RequirementCriterion, RequirementsService } from '../../requirements.service';

import { AuthService } from '../../../auth/auth.service';
@Component({
  selector: 'app-req-overview',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, ReqAttachmentsComponent, ReqCommentsComponent, MarkdownViewComponent],
  templateUrl: './req-overview.component.html',
  styleUrls: ['./req-overview.component.scss']
})
export class ReqOverviewComponent {
  readonly auth = inject(AuthService);
  private requirementsService = inject(RequirementsService);
  req = this.requirementsService.current;

  /** Criteria can only be verified once the requirement is approved (its definition of done is agreed). */
  canVerify = computed(() => this.req()?.status === 'Approved' && this.auth.can('Requirements', 'edit'));
  criteria = computed<RequirementCriterion[]>(() => {
    const r = this.req();
    if (!r) return [];
    // Fall back to the plain list if the server didn't send the read model (older backend).
    return r.criteria ?? (r.acceptanceCriteria ?? []).map((text, index) => ({ index, text, verified: false, verifiedAt: null, note: null }));
  });
  verified = computed(() => this.criteria().filter(c => c.verified).length);
  allVerified = computed(() => this.criteria().length > 0 && this.verified() === this.criteria().length);

  busyIndex = signal<number | null>(null);
  error = signal<string | null>(null);
  conflict = signal(false);
  /** Criterion whose note is being edited, and the draft text. */
  noteIndex = signal<number | null>(null);
  noteDraft = '';

  priorityLabel(p?: string) { return PRIORITIES.find(x => x.value === p)?.label ?? p ?? '—'; }
  priorityHint(p?: string) { return PRIORITIES.find(x => x.value === p)?.hint ?? ''; }

  async toggle(c: RequirementCriterion) {
    // Un-verifying drops the note too; verifying keeps none until one is added.
    await this.send(c, !c.verified, null);
  }

  editNote(c: RequirementCriterion) {
    this.noteDraft = c.note ?? '';
    this.noteIndex.set(c.index);
  }

  cancelNote() { this.noteIndex.set(null); }

  async saveNote(c: RequirementCriterion) {
    if (await this.send(c, true, this.noteDraft.trim() || null)) this.noteIndex.set(null);
  }

  private async send(c: RequirementCriterion, verified: boolean, note: string | null): Promise<boolean> {
    const id = this.req()?.id;
    if (!id) return false;
    this.busyIndex.set(c.index);
    this.error.set(null);
    this.conflict.set(false);
    try {
      await this.requirementsService.verifyCriterion(id, c, verified, note);
      return true;
    } catch (err) {
      const e = err as HttpErrorResponse;
      this.conflict.set(e?.status === 409);
      this.error.set(e?.error?.message || 'Could not update this criterion.');
      return false;
    } finally {
      this.busyIndex.set(null);
    }
  }

  /** After a 409: someone edited the criteria; load the current version. */
  async reload() {
    const r = this.req();
    if (!r?.id) return;
    try {
      this.requirementsService.current.set(await this.requirementsService.get(r.id));
      this.error.set(null);
      this.conflict.set(false);
    } catch {
      this.error.set('Could not reload the requirement.');
    }
  }
}
