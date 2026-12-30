import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TableModule } from 'primeng/table';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { TooltipModule } from 'primeng/tooltip';

import { ToastModule } from 'primeng/toast';
import { MessageService } from 'primeng/api';
import { UsersService, User } from './users.service';
import { UserFormDrawerComponent } from './user-form-drawer.component';
import { TeamsService } from '../../organization/teams/teams.service';
import { AdminAccessService } from '../admin-access.service';
import { RolesService } from '../roles/roles.service';
import { errorMessage } from '../../my-work/my-work-format';
import { inject, ViewChild } from '@angular/core';
import { InviteDialogComponent } from '../invitations/invite-dialog.component';
import { BulkInviteDialogComponent } from '../invitations/bulk-invite-dialog.component';
import { InvitationsListComponent } from '../invitations/invitations-list.component';

@Component({
  selector: 'app-admin-users',
  standalone: true,
  imports: [CommonModule, TableModule, ButtonModule, InputTextModule, ToastModule, TooltipModule, UserFormDrawerComponent, InviteDialogComponent, BulkInviteDialogComponent, InvitationsListComponent],
  providers: [MessageService],
  templateUrl: './users.component.html'
})
export class UsersComponent implements OnInit {
  drawerVisible = false;
  inviteVisible = false;
  bulkVisible = false;
  @ViewChild(InvitationsListComponent) invitations?: InvitationsListComponent;
  onInvited() { this.invitations?.refresh(); }
  drawerMode: 'create' | 'edit' = 'create';
  selectedUser: User | null = null;
  search = '';
  page = 0;
  readonly pageSize = 20;
  access = inject(AdminAccessService);
  private roles = inject(RolesService);

  constructor(public usersService: UsersService, private teamsService: TeamsService, private msg: MessageService) {}

  ngOnInit() {
      this.reload();
      this.teamsService.loadTeams(0, 500);
      this.roles.refreshRoles();
  }

  pages() { return Math.max(1, Math.ceil(this.usersService.totalElements() / this.pageSize)); }
  goPage(p: number) { this.page = Math.max(0, Math.min(p, this.pages() - 1)); this.reload(); }
  reload() { this.usersService.loadUsers(this.page, this.pageSize, this.search); this.access.refresh(); this.roles.refreshRoles(); }

  /** Kept for the drawer's (reload) output and older callers. */
  loadUsers(_: unknown) { this.reload(); }

  onSearch(value: string) {
      this.search = value;
      this.page = 0;
      this.reload();
  }

  openDrawer(mode: 'create' | 'edit', user: User | null = null) {
      this.drawerMode = mode;
      this.selectedUser = user;
      this.drawerVisible = true;
  }

  /** Same rule as the server: an active role whose Administration row allows create, edit or delete. */
  isAdminRole(r: { id?: string; status?: string; permissions?: { module: string; create: boolean; edit: boolean; delete: boolean }[] }) {
      const full = this.roles.roles().find(x => x.id === r.id) ?? r;
      return full.status !== 'Inactive' && !!full.permissions?.some(p => p.module === 'Administration' && (p.create || p.edit || p.delete));
  }

  ago(ts: string | null | undefined) {
      if (!ts) return 'Never';
      const mins = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
      if (mins < 1) return 'Just now';
      if (mins < 60) return `${mins}m ago`;
      if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
      return `${Math.round(mins / 1440)}d ago`;
  }

  async toggleStatus(user: User) {
      if (!user.id || !this.access.canEdit()) return;
      try {
          const u = await this.usersService.toggleStatus(user.id);
          this.reload();
          this.msg.add({ severity: 'success', summary: u.status === 'Inactive' ? 'Deactivated' : 'Activated', detail: `${user.firstName} ${user.lastName ?? ''}`.trim() });
      } catch (e) {
          this.msg.add({ severity: 'error', summary: "Couldn't change status", detail: errorMessage(e) });
      }
  }

  async deleteUser(user: User) {
      if (user.id && confirm(`Delete ${user.firstName} ${user.lastName ?? ''}? Their work items and time stay, but show no owner.`)) {
          try {
              await this.usersService.deleteUser(user.id);
              this.reload();
              this.msg.add({ severity: 'success', summary: 'User deleted', detail: `${user.firstName} ${user.lastName ?? ''}`.trim() });
          } catch (e) {
              this.msg.add({ severity: 'error', summary: "Couldn't delete user", detail: errorMessage(e) });
          }
      }
  }
}
