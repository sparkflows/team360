import { Component, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DialogModule } from 'primeng/dialog';
import { ButtonModule } from 'primeng/button';
import { MessageService } from 'primeng/api';
import { Role } from '../roles.model';
import { RolesService } from '../roles.service';
import { Router } from '@angular/router';

@Component({
  selector: 'app-delete-role-dialog',
  standalone: true,
  imports: [CommonModule, DialogModule, ButtonModule],
  template: `
    <p-dialog [(visible)]="visible" (onHide)="onHide()" [modal]="true" [style]="{ width: '450px' }" header="Delete Role?" [draggable]="false" [resizable]="false">
        
       <div class="flex flex-col gap-4 py-2" *ngIf="role">
           <div class="flex gap-3">
               <i class="pi pi-exclamation-triangle text-3xl text-red-500 mt-1"></i>
               <div class="flex-1">
                   <p class="m-0 mb-2 font-medium text-slate-800 text-lg">Are you sure you want to delete '{{role.name}}'?</p>
                   <p class="m-0 text-sm text-slate-600">This action cannot be undone.</p>
               </div>
           </div>

           <!-- Guard State: Has Users -->
           <div class="bg-amber-50 border border-amber-200 rounded p-4 flex gap-3 mt-2" *ngIf="role.userCount > 0">
               <i class="pi pi-users text-amber-600 mt-0.5"></i>
               <div>
                   <h4 class="m-0 text-amber-900 text-sm font-bold mb-1">Cannot Delete Active Role</h4>
                   <p class="m-0 text-amber-800 text-xs leading-relaxed">
                       <strong>{{role.userCount}} {{ role.userCount === 1 ? 'user is' : 'users are' }}</strong> currently assigned this role. Remove it from them on the Users page first.
                       This role cannot be deleted while users are assigned to it.
                   </p>
               </div>
           </div>

           <!-- Guard State: Safe Delete -->
           <div class="bg-slate-50 border border-slate-200 rounded p-4 flex gap-3 mt-2" *ngIf="role.userCount === 0">
               <i class="pi pi-check-circle text-slate-400 mt-0.5"></i>
               <p class="m-0 text-slate-600 text-sm leading-relaxed">
                   No users are currently assigned to this role. It is safe to delete.
               </p>
           </div>
       </div>

       <ng-template pTemplate="footer">
           <div class="flex justify-end gap-2" *ngIf="role">
               <p-button label="Cancel" severity="secondary" outlined="true" (onClick)="close()"></p-button>
               
               <ng-container *ngIf="role.userCount > 0">
                   <p-button label="Go to Users" severity="warn" (onClick)="goToUsers()"></p-button>
               </ng-container>

               <ng-container *ngIf="role.userCount === 0">
                   <p-button label="Delete Role" severity="danger" [loading]="isDeleting" (onClick)="confirmDelete()"></p-button>
               </ng-container>
           </div>
       </ng-template>

    </p-dialog>
  `
})
export class DeleteRoleDialogComponent {
    @Input() visible = false;
    @Output() visibleChange = new EventEmitter<boolean>();
    @Input() role: Role | null = null;
    
    isDeleting = false;

    constructor(private rolesService: RolesService, private messageService: MessageService, private router: Router) {}

    close() {
        this.visible = false;
        this.visibleChange.emit(this.visible);
    }
    
    onHide() {
        this.visibleChange.emit(this.visible);
    }

    goToUsers() {
        this.close();
        this.router.navigate(['/administration/users']);
    }

    async confirmDelete() {
        if (!this.role || this.role.userCount > 0) return;
        
        this.isDeleting = true;
        try {
            await this.rolesService.deleteRole(this.role.id);
            this.messageService.add({ severity: 'success', summary: 'Success', detail: 'Role deleted successfully.'});
            this.close();
        } catch (err: any) {
            this.messageService.add({ severity: 'error', summary: 'Error', detail: err.message || 'Error deleting role.'});
        } finally {
            this.isDeleting = false;
        }
    }
}
