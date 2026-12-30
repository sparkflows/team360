import { Component, EventEmitter, Input, OnChanges, Output, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BulkRow, InvitationsService, InviteInput, InviteLink, csvCell, parseCsv, toLink } from './invitations.service';
import { InviteLinksComponent } from './invite-links.component';
import { RolesService } from '../roles/roles.service';
import { errorMessage } from '../../my-work/my-work-format';

const HEADERS: Record<string, keyof InviteInput | 'name'> = {
  email: 'email', 'e-mail': 'email', 'work email': 'email', login: 'email',
  name: 'name', 'full name': 'name', 'first name': 'firstName', firstname: 'firstName', first: 'firstName',
  'last name': 'lastName', lastname: 'lastName', last: 'lastName', surname: 'lastName',
  team: 'team', squad: 'team', department: 'department', dept: 'department', region: 'region', 'holiday region': 'region',
  roles: 'roleNames', role: 'roleNames'
};
const ORDER = ['email', 'first name', 'last name', 'team', 'department', 'region', 'roles'];

/**
 * Invite many people at once from CSV (pasted or uploaded), or from rows handed in (e.g. selected employees).
 * Check first (nothing is created); create is all-or-nothing, so a bad row never leaves a half-done batch.
 */
@Component({
  selector: 'app-bulk-invite-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, InviteLinksComponent],
  template: `
  @if (visible) {
  <div class="fixed inset-0 z-[1000] bg-slate-900/40 flex items-start justify-center p-4 overflow-y-auto" (click)="close()">
    <div class="bg-white rounded-xl shadow-xl w-full max-w-[920px] mt-8 text-slate-800" (click)="$event.stopPropagation()">
      <div class="px-5 py-3 border-b border-slate-200 flex items-center">
        <h2 class="text-lg font-bold m-0">Bulk invite</h2>
        <button (click)="close()" class="ml-auto text-slate-400 hover:text-slate-700"><i class="pi pi-times"></i></button>
      </div>
      <div class="p-5 flex flex-col gap-3">
        @if (links().length) {
          <app-invite-links [links]="links()"></app-invite-links>
        } @else {
          @if (!fromRows) {
            <p class="text-[12px] text-slate-500 m-0">Paste CSV (or tab-separated rows copied from a spreadsheet) or upload a .csv file. First row is the header.
              Columns: <code class="text-[11px]">email</code> (required), <code class="text-[11px]">first name</code>, <code class="text-[11px]">last name</code> (or one <code class="text-[11px]">name</code>), <code class="text-[11px]">team</code>, <code class="text-[11px]">department</code>, <code class="text-[11px]">region</code>, <code class="text-[11px]">roles</code> (role names separated by <code>;</code>).
              <button (click)="template()" class="text-indigo-600 font-bold">Download template</button></p>
            <textarea [ngModel]="text()" (ngModelChange)="text.set($event); checked.set(null)" rows="7" spellcheck="false"
                      class="w-full px-3 py-2 border border-slate-200 rounded-md text-[12px] font-mono" [placeholder]="placeholder"></textarea>
            <div class="flex items-center gap-3">
              <label class="px-3 py-1.5 rounded-md border border-slate-200 text-[12px] font-bold text-slate-600 cursor-pointer hover:bg-slate-50"><i class="pi pi-upload text-[11px]"></i> Upload CSV
                <input type="file" accept=".csv,.tsv,.txt,text/csv" class="hidden" (change)="upload($event)"></label>
              @if (parsed().headerError) { <span class="text-[12px] text-red-600 font-bold">{{ parsed().headerError }}</span> }
              @else if (parsed().rows.length) { <span class="text-[12px] text-slate-500">{{ parsed().rows.length }} {{ parsed().rows.length === 1 ? 'person' : 'people' }} found</span> }
            </div>
          } @else {
            <p class="text-[12px] text-slate-500 m-0">Inviting {{ parsed().rows.length }} selected {{ parsed().rows.length === 1 ? 'employee' : 'employees' }}. Roles are matched to employee titles where a role has the same name; add more below.</p>
          }
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-[12px] font-bold">Also give everyone:</span>
            @for (r of activeRoles(); track r.id) {
              <button type="button" (click)="toggle(r.name)" class="px-2 py-0.5 rounded-full border text-[11px] font-bold"
                      [class]="extra().has(r.name) ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200'">{{ r.name }}</button>
            }
          </div>

          @if (parsed().rows.length) {
            <div class="border border-slate-200 rounded-lg overflow-auto max-h-80">
              <table class="w-full text-[12px]">
                <thead class="bg-slate-50 sticky top-0"><tr class="text-left text-[10px] uppercase tracking-widest text-slate-400">
                  <th class="p-2 w-8">#</th><th class="p-2">Email</th><th class="p-2">Name</th><th class="p-2">Team / Dept</th><th class="p-2">Region</th><th class="p-2">Roles</th><th class="p-2">Check</th></tr></thead>
                <tbody>
                  @for (r of parsed().rows; track $index; let i = $index) {
                    <tr class="border-t border-slate-100" [class.bg-red-50]="problems(i).length">
                      <td class="p-2 text-slate-400">{{ i + 1 }}</td>
                      <td class="p-2 font-bold">{{ r.email || '—' }}</td>
                      <td class="p-2">{{ r.firstName }} {{ r.lastName }}</td>
                      <td class="p-2">{{ r.team }}@if (r.team && r.department) { · }{{ r.department }}</td>
                      <td class="p-2">{{ r.region }}</td>
                      <td class="p-2">{{ rolesOf(r).join(', ') }}</td>
                      <td class="p-2">
                        @if (problems(i).length) { @for (p of problems(i); track p) { <div class="text-red-700 font-bold">{{ p }}</div> } }
                        @else if (checked()) { <span class="text-emerald-700 font-bold"><i class="pi pi-check text-[10px]"></i> OK</span> }
                        @else { <span class="text-slate-400">—</span> }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          @if (error()) { <p class="text-[12px] text-red-600 font-bold m-0">{{ error() }}</p> }
          @if (checked() && !checked()!.ok) { <p class="text-[12px] text-red-700 m-0">Fix the rows marked in red and check again. Nothing has been created.</p> }
        }
      </div>
      <div class="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
        @if (links().length) {
          <button (click)="close()" class="px-3 py-2 rounded-md bg-indigo-600 text-white text-[12px] font-bold">Done</button>
        } @else {
          <button (click)="close()" class="px-3 py-2 rounded-md border border-slate-200 bg-white text-[12px] font-bold text-slate-600">Cancel</button>
          <button (click)="check()" [disabled]="busy() || !parsed().rows.length" class="px-3 py-2 rounded-md border border-indigo-200 bg-white text-[12px] font-bold text-indigo-700 disabled:opacity-50">Check</button>
          <button (click)="create()" [disabled]="busy() || !checked()?.ok" class="px-3 py-2 rounded-md bg-indigo-600 text-white text-[12px] font-bold disabled:opacity-50"
                  [title]="checked()?.ok ? '' : 'Check the list first'"><i class="pi pi-send text-[11px]"></i> Create {{ parsed().rows.length || '' }} invitations</button>
        }
      </div>
    </div>
  </div>
  }
  `
})
export class BulkInviteDialogComponent implements OnChanges {
  @Input() visible = false;
  @Output() visibleChange = new EventEmitter<boolean>();
  /** Rows supplied by the caller (e.g. selected employees) instead of CSV. */
  @Input() fromRows: InviteInput[] | null = null;
  @Output() created = new EventEmitter<void>();

  private service = inject(InvitationsService);
  private roles = inject(RolesService);

  readonly placeholder = 'email,first name,last name,team,department,region,roles\nasha@company.com,Asha,Rao,Platform,Engineering,India,Software Engineer';
  text = signal('');
  extra = signal<Set<string>>(new Set());
  checked = signal<{ ok: boolean; rows: BulkRow[] } | null>(null);
  links = signal<InviteLink[]>([]);
  busy = signal(false);
  error = signal<string | null>(null);
  activeRoles = computed(() => this.roles.roles().filter(r => r.status !== 'Inactive'));

  parsed = computed<{ rows: InviteInput[]; headerError?: string }>(() => {
    if (this.fromRows) return { rows: this.fromRows };
    const table = parseCsv(this.text());
    if (!table.length) return { rows: [] };
    const cols = table[0].map(h => HEADERS[h.toLowerCase().replace(/[_*]/g, ' ').replace(/\s+/g, ' ').trim()]);
    if (!cols.includes('email')) return { rows: [], headerError: 'The first row must be a header with an "email" column.' };
    const rows = table.slice(1).map(cells => {
      const r: InviteInput = { email: '' };
      cols.forEach((c, i) => {
        const v = cells[i] ?? '';
        if (!c || !v) return;
        if (c === 'name') { const [f, ...l] = v.split(/\s+/); r.firstName ??= f; r.lastName ??= l.join(' ') || null; }
        else if (c === 'roleNames') r.roleNames = v.split(/[;|]/).map(x => x.trim()).filter(Boolean);
        else (r as unknown as Record<string, string>)[c] = v;
      });
      return r;
    });
    return { rows };
  });

  ngOnChanges() {
    if (!this.visible) return;
    this.roles.refreshRoles();
    this.text.set('');
    this.extra.set(new Set());
    this.checked.set(null);
    this.links.set([]);
    this.error.set(null);
  }
  close() { this.visible = false; this.visibleChange.emit(false); }
  toggle(name: string) { const s = new Set(this.extra()); s.has(name) ? s.delete(name) : s.add(name); this.extra.set(s); this.checked.set(null); }
  rolesOf(r: InviteInput) { return [...new Set([...(r.roleNames ?? []), ...this.extra()])]; }
  problems(i: number) { return this.checked()?.rows[i]?.errors ?? []; }

  private body() { return this.parsed().rows.map(r => ({ ...r, roleNames: this.rolesOf(r) })); }

  async check() {
    this.busy.set(true); this.error.set(null);
    try { const r = await this.service.bulk(this.body(), true); this.checked.set({ ok: r.ok, rows: r.rows }); }
    catch (e) { this.error.set(errorMessage(e)); }
    finally { this.busy.set(false); }
  }

  async create() {
    this.busy.set(true); this.error.set(null);
    try {
      const r = await this.service.bulk(this.body(), false);
      if (!r.ok) { this.checked.set({ ok: false, rows: r.rows }); return; }
      this.links.set(r.rows.filter(x => x.created).map(x => toLink(x.created!)));
      this.created.emit();
    } catch (e) { this.error.set(errorMessage(e)); }
    finally { this.busy.set(false); }
  }

  async upload(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (!f) return;
    if (f.size > 2_000_000) { this.error.set('That file is over 2 MB.'); return; }
    this.text.set(await f.text());
    this.checked.set(null);
    (ev.target as HTMLInputElement).value = '';
  }

  template() {
    const csv = ORDER.join(',') + '\n' + ['asha@company.com', 'Asha', 'Rao', 'Platform', 'Engineering', 'India', 'Software Engineer'].map(csvCell).join(',') + '\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'invite-template.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}
