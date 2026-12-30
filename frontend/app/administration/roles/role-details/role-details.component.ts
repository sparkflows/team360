import { Component, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule } from 'primeng/button';
import { Role, isAdminRole, normalizePermissions } from '../roles.model';
import { PermissionMatrixComponent } from '../permission-matrix/permission-matrix.component';

@Component({
  selector: 'app-role-details',
  standalone: true,
  imports: [CommonModule, ButtonModule, PermissionMatrixComponent],
  template: `
    <div class="flex flex-col h-full bg-white rounded-lg border border-slate-200 p-6 shadow-sm overflow-hidden" *ngIf="role">
        <!-- Header -->
        <div class="flex justify-between items-start mb-6">
            <div>
                <h2 class="text-2xl font-bold text-slate-800 m-0">{{role.name}}</h2>
                <div class="mt-2 inline-flex">
                   <span class="px-2 py-1 text-xs font-bold rounded"
                         [ngClass]="role.status === 'Active' ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-600'">
                       {{role.status}} Role
                   </span>
                   <span class="ml-2 px-2 py-1 text-xs font-bold rounded bg-blue-50 text-blue-700 border border-blue-100" *ngIf="role.type === 'System Role'">
                       System Role
                   </span>
                   <span class="ml-2 px-2 py-1 text-xs font-bold rounded bg-amber-50 text-amber-800 border border-amber-200" *ngIf="isAdmin()">
                       <i class="pi pi-shield text-[10px]"></i> Administrator
                   </span>
                   <span class="ml-2 px-2 py-1 text-xs font-semibold rounded bg-slate-50 text-slate-600 border border-slate-200">
                       {{ role.userCount }} {{ role.userCount === 1 ? 'user' : 'users' }}
                   </span>
                </div>
            </div>
            <div class="flex gap-2">
                <p-button label="Export CSV" icon="pi pi-download" outlined="true" severity="secondary" size="small" (onClick)="exportCsv()"></p-button>
                <p-button label="Edit Permissions" icon="pi pi-pencil" severity="success" size="small" (onClick)="onEdit.emit(role)"></p-button>
            </div>
        </div>

        <p class="text-xs text-slate-500 mt-0 mb-3">
            <i class="pi pi-info-circle text-[11px]"></i> For whoever is <strong>acting as</strong> this role: <strong>View</strong> decides which pages they see and which data they can load;
            <strong>Create</strong>, <strong>Edit</strong>, <strong>Delete</strong> and <strong>Assign</strong> decide what they can change there; on <strong>Administration</strong> any of the first three makes them an administrator.
            Timesheets and leave are approved by each person's <strong>manager</strong> (set under Users) or an administrator, not by role. <strong>Approve</strong> on Company Tracker means they hear about missed jobs and get the weekly summary email. Project budgets and spending are shown to roles with View on Reports, or with Create, Edit or Delete on Projects. Home page: <strong>{{ role.homePage || '/dashboard' }}</strong>.
        </p>

        <!-- Matrix -->
        <div class="flex-1 overflow-y-auto w-full">
            <app-permission-matrix [permissions]="rows()" [editMode]="false"></app-permission-matrix>
        </div>
    </div>
    
    <div class="flex flex-col items-center justify-center h-full bg-white rounded-lg border border-slate-200 p-6 shadow-sm text-center" *ngIf="!role">
        <i class="pi pi-shield text-4xl text-slate-300 mb-3"></i>
        <h3 class="font-bold text-lg text-slate-600 m-0">No Role Selected</h3>
        <p class="text-sm text-slate-500 m-0 mt-1">Select a role from the list to view its permissions matrix.</p>
    </div>
  `
})
export class RoleDetailsComponent {
    @Input() role!: Role | null;
    @Output() onEdit = new EventEmitter<Role>();

    isAdmin() { return isAdminRole(this.role); }
    rows() { return normalizePermissions(this.role?.permissions); }

    exportCsv() {
        if (!this.role) return;
        const cols = ['view', 'create', 'edit', 'delete', 'assign', 'approve'] as const;
        const lines = [['Module', ...cols].join(',')].concat(this.rows().map(p => [p.module, ...cols.map(c => p[c] ? 'yes' : '')].join(',')));
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
        a.download = `role-${this.role.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-permissions.csv`;
        a.click();
    }
}
