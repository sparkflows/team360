import { Component, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../../auth/auth.service';
import { MarkdownViewComponent } from '../../../components/markdown/markdown-view.component';
import { RequirementsService } from '../../../requirements/requirements.service';
import { ItemBodyComponent } from '../../../work-items/item-body.component';
import { WorkItemsService } from '../../../work-items/work-items.service';
import { ProjectComment, ProjectsService } from '../../projects.service';

/** Every comment on the project's requirements and work items, newest first, so leads can see what's going on. */
@Component({
  selector: 'app-project-comments',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, ItemBodyComponent, MarkdownViewComponent],
  template: `
    <div class="mt-2 bg-white border border-slate-200 rounded-xl p-5 text-slate-800">
      <div class="flex flex-wrap items-center gap-2 mb-4 text-[12px]">
        <h3 class="m-0 mr-auto text-[15px] font-bold">Comments</h3>
        <input [ngModel]="q()" (ngModelChange)="q.set($event)" placeholder="Search comments" aria-label="Search comments" class="px-2 py-1.5 border border-slate-200 rounded-md w-48">
        <select [ngModel]="author()" (ngModelChange)="author.set($event)" aria-label="Person" class="px-2 py-1.5 border border-slate-200 rounded-md bg-white">
          <option value="">Everyone</option>
          @for (a of authors(); track a) { <option [value]="a">{{ a }}</option> }
        </select>
        <select [ngModel]="on()" (ngModelChange)="on.set($event)" aria-label="Commented on" class="px-2 py-1.5 border border-slate-200 rounded-md bg-white">
          <option value="">Requirements and work items</option><option value="requirement">Requirements</option><option value="workItem">Work items</option>
        </select>
        <button type="button" (click)="reload()" [disabled]="loading()" title="Refresh" aria-label="Refresh" class="px-2 py-1.5 border border-slate-200 rounded-md"><i class="pi pi-sync text-[11px]" [class.pi-spin]="loading()"></i></button>
      </div>
      @if (error()) { <p class="text-[13px] text-red-700" role="alert">{{ error() }}</p> }
      <ul class="list-none m-0 p-0 divide-y divide-slate-100">
        @for (c of shown(); track c.id) {
          <li class="py-3 text-[13px]">
            <div class="flex flex-wrap items-center gap-2 text-[12px] text-slate-400">
              <strong class="text-[13px] text-slate-800">{{ c.authorName || 'Unknown user' }}</strong> on
              @if (canOpen(c)) { <a [routerLink]="link(c)" class="font-bold text-indigo-600 hover:underline">{{ c.code }} {{ c.title }}</a> }
              @else { <span class="font-bold text-slate-600">{{ c.code }} {{ c.title }}</span> }
              <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold">{{ c.status }}</span>
              <span class="ml-auto" [title]="c.createdAt | date:'full'">{{ c.createdAt | date:'MMM d, y, h:mm a' }}</span>
            </div>
            @if (c.files.length) {
              @defer (on viewport) { <app-item-body class="mt-1" [store]="storeOf(c)" [itemId]="c.subjectId" [text]="c.body" [files]="c.files"></app-item-body> }
              @placeholder { <div class="mt-1"><app-markdown-view [text]="c.body"></app-markdown-view></div> }
            } @else { <app-markdown-view class="block mt-1" [text]="c.body"></app-markdown-view> }
          </li>
        } @empty { @if (!loading() && !error()) {
          <li class="py-6 text-[13px] text-slate-400">{{ all().length ? 'No comments match these filters.' : 'No comments yet. Comments added on this project\\'s requirements and work items show up here.' }}</li> } }
      </ul>
      @if (all().length >= 300) { <p class="mt-3 mb-0 text-[12px] text-slate-400">Showing the latest 300 comments.</p> }
    </div>
  `
})
export class ProjectCommentsComponent {
  private projects = inject(ProjectsService);
  private auth = inject(AuthService);
  private requirements = inject(RequirementsService);
  private workItems = inject(WorkItemsService);

  all = signal<ProjectComment[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);
  q = signal('');
  author = signal('');
  on = signal('');
  private projectId = computed(() => this.projects.current()?.id ?? null);

  authors = computed(() => [...new Set(this.all().map(c => c.authorName).filter((n): n is string => !!n))].sort());
  shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.all().filter(c => (!this.on() || c.on === this.on()) && (!this.author() || c.authorName === this.author())
      && (!q || `${c.body} ${c.code} ${c.title}`.toLowerCase().includes(q)));
  });

  constructor() { effect(() => { if (this.projectId()) this.reload(); }); }

  async reload() {
    const id = this.projectId();
    if (!id) return;
    this.loading.set(true);
    this.error.set(null);
    try {
      const list = await this.projects.listComments(id);
      if (id === this.projectId()) this.all.set(list);
    } catch (e) {
      this.error.set((e as HttpErrorResponse)?.error?.message || 'Could not load the comments.');
    } finally {
      this.loading.set(false);
    }
  }

  storeOf(c: ProjectComment) { return c.on === 'requirement' ? this.requirements : this.workItems; }
  link(c: ProjectComment) { return c.on === 'requirement' ? ['/requirements', c.code] : ['/work-items/item', c.code]; }
  canOpen(c: ProjectComment) { return this.auth.canView(c.on === 'requirement' ? '/requirements' : '/work-items'); }
}
