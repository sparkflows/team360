import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Invitation, InvitationsService, InviteLink, toLink } from './invitations.service';
import { InviteLinksComponent } from './invite-links.component';
import { AdminAccessService } from '../admin-access.service';
import { errorMessage } from '../../my-work/my-work-format';

type Filter = 'Open' | 'Accepted' | 'Revoked' | 'All';

/** Invitations sent from this workspace, with new-link and revoke. */
@Component({
  selector: 'app-invitations-list',
  standalone: true,
  imports: [CommonModule, InviteLinksComponent],
  template: `
  <div class="card p-4 border border-slate-200 rounded-lg bg-white mt-5">
    <div class="flex items-center gap-3 mb-3">
      <h2 class="text-base font-bold m-0 text-slate-800">Invitations</h2>
      <div class="flex gap-1 text-[11px] font-bold">
        @for (f of filters; track f) {
          <button (click)="filter.set(f)" class="px-2 py-1 rounded-md border" [class]="filter() === f ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-200'">
            {{ f }} <span class="opacity-70">{{ count(f) }}</span></button>
        }
      </div>
    </div>
    @if (fresh().length) { <div class="mb-3"><app-invite-links [links]="fresh()"></app-invite-links></div> }
    @if (error()) { <p class="text-[12px] text-red-600 font-bold">{{ error() }}</p> }
    <table class="w-full text-left text-xs">
      <thead><tr class="text-[10px] font-bold tracking-widest uppercase text-slate-400 border-b border-slate-200">
        <th class="p-2">Email</th><th class="p-2">Name</th><th class="p-2">Team / Dept</th><th class="p-2">Roles</th><th class="p-2">Status</th><th class="p-2">Invited</th><th class="p-2 text-right">Actions</th></tr></thead>
      <tbody>
        @for (i of shown(); track i.id) {
          <tr class="border-b border-slate-100">
            <td class="p-2 font-medium text-slate-800">{{ i.email }}</td>
            <td class="p-2">{{ i.firstName }} {{ i.lastName }}</td>
            <td class="p-2">{{ i.team }}@if (i.team && i.department) { · }{{ i.department }}</td>
            <td class="p-2">@for (r of i.roles; track r.id) { <span class="inline-block mr-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">{{ r.name }}</span> }</td>
            <td class="p-2"><span class="px-2 py-0.5 rounded border text-[10px] font-bold uppercase" [class]="badge(i.status)">{{ i.status }}</span>
              <div class="text-[10px] text-slate-400 mt-0.5">
                @switch (i.status) {
                  @case ('Pending') { expires {{ i.expiresAt | date: 'MMM d' }} }
                  @case ('Expired') { expired {{ i.expiresAt | date: 'MMM d' }} }
                  @case ('Accepted') { {{ i.acceptedAt | date: 'MMM d' }} }
                }
              </div></td>
            <td class="p-2 text-slate-500">{{ i.createdAt | date: 'MMM d' }}@if (i.invitedByName) { <div class="text-[10px]">by {{ i.invitedByName }}</div> }</td>
            <td class="p-2 text-right whitespace-nowrap">
              @if (i.status !== 'Accepted' && access.canEdit()) {
                <button (click)="regenerate(i)" [disabled]="busy()" class="px-2 py-1 rounded border border-slate-200 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50"
                        title="Make a new link (the old one stops working) valid for 7 more days"><i class="pi pi-refresh text-[10px]"></i> New link</button>
              }
              @if (i.status === 'Pending' && access.canEdit()) {
                <button (click)="revoke(i)" [disabled]="busy()" class="ml-1 px-2 py-1 rounded border border-slate-200 text-[11px] font-bold text-red-600 hover:bg-red-50">Revoke</button>
              }
            </td>
          </tr>
        } @empty {
          <tr><td colspan="7" class="p-6 text-center text-slate-400 font-semibold">{{ list().length ? 'No ' + filter().toLowerCase() + ' invitations.' : 'No invitations yet. Use "Invite user" or "Bulk invite".' }}</td></tr>
        }
      </tbody>
    </table>
  </div>
  `
})
export class InvitationsListComponent implements OnInit {
  private service = inject(InvitationsService);
  access = inject(AdminAccessService);
  readonly filters: Filter[] = ['Open', 'Accepted', 'Revoked', 'All'];
  filter = signal<Filter>('Open');
  fresh = signal<InviteLink[]>([]);
  busy = signal(false);
  error = signal<string | null>(null);
  list = this.service.invitations;
  shown = computed(() => this.list().filter(i => this.matches(i, this.filter())));

  ngOnInit() { this.service.refresh(); }
  refresh() { return this.service.refresh(); }

  private matches(i: Invitation, f: string) {
    return f === 'All' || (f === 'Open' ? i.status === 'Pending' || i.status === 'Expired' : i.status === f);
  }
  count(f: string) { return this.list().filter(i => this.matches(i, f)).length; }
  badge(s: string) {
    return s === 'Pending' ? 'bg-amber-50 text-amber-800 border-amber-200' : s === 'Accepted' ? 'bg-green-50 text-green-700 border-green-200'
      : s === 'Expired' ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-red-50 text-red-700 border-red-200';
  }

  async regenerate(i: Invitation) {
    this.busy.set(true); this.error.set(null);
    try { this.fresh.set([toLink(await this.service.regenerate(i.id))]); await this.service.refresh(); }
    catch (e) { this.error.set(errorMessage(e)); }
    finally { this.busy.set(false); }
  }

  async revoke(i: Invitation) {
    if (!confirm(`Revoke the invitation for ${i.email}? Their link stops working.`)) return;
    this.busy.set(true); this.error.set(null);
    try { await this.service.revoke(i.id); this.fresh.set([]); await this.service.refresh(); }
    catch (e) { this.error.set(errorMessage(e)); }
    finally { this.busy.set(false); }
  }
}
