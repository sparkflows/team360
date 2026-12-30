import { Component, EventEmitter, Input, OnChanges, OnInit, Output, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { InvitationsService, InviteInput, InviteLink, toLink } from './invitations.service';
import { InviteLinksComponent } from './invite-links.component';
import { RolesService } from '../roles/roles.service';
import { TeamsService } from '../../organization/teams/teams.service';
import { CalendarsService } from '../../organization/calendars/calendars.service';
import { errorMessage } from '../../my-work/my-work-format';

/** Invite one person: email, optional profile and roles → a one-time sign-up link. */
@Component({
  selector: 'app-invite-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, InviteLinksComponent],
  template: `
  @if (visible) {
  <div class="fixed inset-0 z-[1000] bg-slate-900/40 flex items-start justify-center p-4 overflow-y-auto" (click)="close()">
    <div class="bg-white rounded-xl shadow-xl w-full max-w-[640px] mt-12 text-slate-800" (click)="$event.stopPropagation()">
      <div class="px-5 py-3 border-b border-slate-200 flex items-center">
        <h2 class="text-lg font-bold m-0">Invite a user</h2>
        <button (click)="close()" class="ml-auto text-slate-400 hover:text-slate-700"><i class="pi pi-times"></i></button>
      </div>
      <div class="p-5 flex flex-col gap-4">
        @if (links().length) {
          <app-invite-links [links]="links()"></app-invite-links>
        } @else {
          <p class="text-[12px] text-slate-500 m-0">They get a link to set their own password. Their account starts with the details and roles below (they can fix their name when accepting).</p>
          <div class="flex flex-col gap-1">
            <label class="text-[12px] font-bold">Work email <span class="text-red-500">*</span></label>
            <input [(ngModel)]="form.email" name="email" type="email" class="px-3 py-2 border border-slate-200 rounded-md text-sm" placeholder="name@company.com" autofocus>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div class="flex flex-col gap-1"><label class="text-[12px] font-bold">First name</label><input [(ngModel)]="form.firstName" class="px-3 py-2 border border-slate-200 rounded-md text-sm"></div>
            <div class="flex flex-col gap-1"><label class="text-[12px] font-bold">Last name</label><input [(ngModel)]="form.lastName" class="px-3 py-2 border border-slate-200 rounded-md text-sm"></div>
            <div class="flex flex-col gap-1"><label class="text-[12px] font-bold">Department</label><input [(ngModel)]="form.department" list="inv-deps" class="px-3 py-2 border border-slate-200 rounded-md text-sm"></div>
            <div class="flex flex-col gap-1"><label class="text-[12px] font-bold">Team</label><input [(ngModel)]="form.team" list="inv-teams" class="px-3 py-2 border border-slate-200 rounded-md text-sm"></div>
            <div class="flex flex-col gap-1 col-span-2"><label class="text-[12px] font-bold">Holiday region</label><input [(ngModel)]="form.region" list="inv-regions" placeholder="Global only" class="px-3 py-2 border border-slate-200 rounded-md text-sm"></div>
          </div>
          <datalist id="inv-deps">@for (d of departments(); track d) { <option [value]="d"></option> }</datalist>
          <datalist id="inv-teams">@for (t of squads(); track t) { <option [value]="t"></option> }</datalist>
          <datalist id="inv-regions">@for (r of regions(); track r) { <option [value]="r"></option> }</datalist>
          <div class="flex flex-col gap-1">
            <label class="text-[12px] font-bold">Roles</label>
            <div class="flex flex-wrap gap-1.5">
              @for (r of activeRoles(); track r.id) {
                <button type="button" (click)="toggle(r.id)" class="px-2.5 py-1 rounded-full border text-[12px] font-bold"
                        [class]="roleIds().has(r.id) ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'">{{ r.name }}</button>
              } @empty { <span class="text-[12px] text-slate-400">No roles defined yet.</span> }
            </div>
            <span class="text-[11px] text-slate-400">They can switch between their roles after signing in. Without a role they can't open anything.</span>
          </div>
          @if (error()) { <p class="text-[12px] text-red-600 font-bold m-0">{{ error() }}</p> }
        }
      </div>
      <div class="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
        @if (links().length) {
          <button (click)="again()" class="px-3 py-2 rounded-md border border-slate-200 bg-white text-[12px] font-bold text-slate-600">Invite another</button>
          <button (click)="close()" class="px-3 py-2 rounded-md bg-indigo-600 text-white text-[12px] font-bold">Done</button>
        } @else {
          <button (click)="close()" class="px-3 py-2 rounded-md border border-slate-200 bg-white text-[12px] font-bold text-slate-600">Cancel</button>
          <button (click)="send()" [disabled]="busy() || !form.email.trim()" class="px-3 py-2 rounded-md bg-indigo-600 text-white text-[12px] font-bold disabled:opacity-50"><i class="pi pi-send text-[11px]"></i> Create invitation</button>
        }
      </div>
    </div>
  </div>
  }
  `
})
export class InviteDialogComponent implements OnInit, OnChanges {
  @Input() visible = false;
  @Output() visibleChange = new EventEmitter<boolean>();
  /** Prefill (e.g. from an employee record). */
  @Input() prefill: Partial<InviteInput> & { roleNames?: string[] } | null = null;
  @Output() created = new EventEmitter<void>();

  private service = inject(InvitationsService);
  private roles = inject(RolesService);
  private teams = inject(TeamsService);
  private calendars = inject(CalendarsService);

  form: InviteInput = { email: '' };
  roleIds = signal<Set<string>>(new Set());
  links = signal<InviteLink[]>([]);
  busy = signal(false);
  error = signal<string | null>(null);
  regions = signal<string[]>([]);
  activeRoles = computed(() => this.roles.roles().filter(r => r.status !== 'Inactive'));
  departments = computed(() => [...new Set(this.teams.teams().map(t => t.department).filter(Boolean))].sort());
  squads = computed(() => [...new Set(this.teams.teams().map(t => t.name).filter(Boolean))].sort());

  ngOnInit() {
    this.roles.refreshRoles();
    if (!this.teams.teams().length) this.teams.loadTeams(0, 500);
    this.calendars.events().then(es => this.regions.set([...new Set(es.map(e => e.region).filter(r => !!r && r.toLowerCase() !== 'global') as string[])].sort())).catch(() => {});
  }
  ngOnChanges() { if (this.visible) this.reset(); }

  private reset() {
    const p = this.prefill ?? {};
    this.form = { email: p.email ?? '', firstName: p.firstName ?? '', lastName: p.lastName ?? '', team: p.team ?? '', department: p.department ?? '', region: p.region ?? '', engineerId: p.engineerId ?? null };
    const byName = (p.roleNames ?? []).map(n => this.roles.roles().find(r => r.name.toLowerCase() === n.toLowerCase())?.id).filter(Boolean) as string[];
    this.roleIds.set(new Set([...(p.roleIds ?? []), ...byName]));
    this.links.set([]);
    this.error.set(null);
  }
  toggle(id: string) { const s = new Set(this.roleIds()); s.has(id) ? s.delete(id) : s.add(id); this.roleIds.set(s); }
  again() { this.prefill = null; this.reset(); }
  close() { this.visible = false; this.visibleChange.emit(false); }

  async send() {
    this.busy.set(true);
    this.error.set(null);
    try {
      const c = await this.service.create({ ...this.form, email: this.form.email.trim(), roleIds: [...this.roleIds()] });
      this.links.set([toLink(c)]);
      this.created.emit();
    } catch (e) { this.error.set(errorMessage(e)); }
    finally { this.busy.set(false); }
  }
}
