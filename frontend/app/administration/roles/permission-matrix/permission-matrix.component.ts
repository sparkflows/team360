import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CheckboxModule } from 'primeng/checkbox';
import { FormsModule } from '@angular/forms';
import { Permission, MANAGER_APPROVED } from '../roles.model';

@Component({
  selector: 'app-permission-matrix',
  standalone: true,
  imports: [CommonModule, CheckboxModule, FormsModule],
  template: `
    <div class="overflow-x-auto border border-slate-200 rounded-lg">
        <table class="w-full text-sm text-left border-collapse">
            <thead class="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs">
                <tr>
                    <th class="p-2 sm:p-3 font-semibold">Module Area</th>
                    <th class="p-2 sm:p-3 font-semibold text-center">View</th>
                    <th class="p-2 sm:p-3 font-semibold text-center">Create</th>
                    <th class="p-2 sm:p-3 font-semibold text-center">Edit</th>
                    <th class="p-2 sm:p-3 font-semibold text-center">Delete</th>
                    <th class="p-2 sm:p-3 font-semibold text-center">Assign</th>
                    <th class="p-2 sm:p-3 font-semibold text-center">Approve</th>
                </tr>
            </thead>
            <tbody>
                <tr *ngFor="let perm of permissions; let last = last" [ngClass]="{'border-b border-slate-100': !last, 'hover:bg-slate-50': true}">
                    <td class="p-2 sm:p-3 font-medium text-slate-700 whitespace-nowrap">{{perm.module}}</td>
                    <td class="p-2 sm:p-3 text-center">
                        <i *ngIf="!editMode" class="pi pi-check text-green-500" [class.hidden]="!perm.view"></i>
                        <p-checkbox *ngIf="editMode" [(ngModel)]="perm.view" [ngModelOptions]="{standalone: true}" [binary]="true"></p-checkbox>
                    </td>
                    <td class="p-2 sm:p-3 text-center">
                        <i *ngIf="!editMode" class="pi pi-check text-green-500" [class.hidden]="!perm.create"></i>
                        <p-checkbox *ngIf="editMode" [(ngModel)]="perm.create" [ngModelOptions]="{standalone: true}" [binary]="true"></p-checkbox>
                    </td>
                    <td class="p-2 sm:p-3 text-center">
                        <i *ngIf="!editMode" class="pi pi-check text-green-500" [class.hidden]="!perm.edit"></i>
                        <p-checkbox *ngIf="editMode" [(ngModel)]="perm.edit" [ngModelOptions]="{standalone: true}" [binary]="true"></p-checkbox>
                    </td>
                    <td class="p-2 sm:p-3 text-center">
                        <i *ngIf="!editMode" class="pi pi-check text-green-500" [class.hidden]="!perm.delete"></i>
                        <p-checkbox *ngIf="editMode" [(ngModel)]="perm.delete" [ngModelOptions]="{standalone: true}" [binary]="true"></p-checkbox>
                    </td>
                    <td class="p-2 sm:p-3 text-center">
                        <i *ngIf="!editMode" class="pi pi-check text-green-500" [class.hidden]="!perm.assign"></i>
                        <p-checkbox *ngIf="editMode" [(ngModel)]="perm.assign" [ngModelOptions]="{standalone: true}" [binary]="true"></p-checkbox>
                    </td>
                    <td class="p-2 sm:p-3 text-center">
                        <span *ngIf="byManager.includes(perm.module)" class="text-[11px] text-slate-400" title="Approved by the person's manager or an administrator">by manager</span>
                        <i *ngIf="!editMode && !byManager.includes(perm.module)" class="pi pi-check text-green-500" [class.hidden]="!perm.approve"></i>
                        <p-checkbox *ngIf="editMode && !byManager.includes(perm.module)" [(ngModel)]="perm.approve" [ngModelOptions]="{standalone: true}" [binary]="true"></p-checkbox>
                    </td>
                </tr>
                <tr *ngIf="!permissions || permissions.length === 0">
                    <td colspan="7" class="p-6 text-center text-slate-500 bg-slate-50">
                        No permissions configured.
                    </td>
                </tr>
            </tbody>
        </table>
    </div>
  `
})
export class PermissionMatrixComponent {
  readonly byManager = MANAGER_APPROVED;
  @Input() permissions: Permission[] = [];
  @Input() editMode: boolean = false;
  
  // Future interactions like Select All row/columns will be implemented here during the drawer task
}
