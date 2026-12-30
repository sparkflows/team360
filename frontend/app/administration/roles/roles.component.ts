import { Component, Signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule } from 'primeng/button';
import { ToastModule } from 'primeng/toast';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { RoleListComponent } from './role-list/role-list.component';
import { RoleDetailsComponent } from './role-details/role-details.component';
import { RoleFormDrawerComponent, DrawerMode } from './role-form-drawer/role-form-drawer.component';
import { DeleteRoleDialogComponent } from './delete-role-dialog/delete-role-dialog.component';
import { RolesService } from './roles.service';
import { Role } from './roles.model';
import { MessageService, ConfirmationService } from 'primeng/api';

@Component({
  selector: 'app-roles-permissions',
  standalone: true,
  imports: [
      CommonModule, 
      ButtonModule, 
      ToastModule, 
      ConfirmDialogModule,
      RoleListComponent, 
      RoleDetailsComponent,
      RoleFormDrawerComponent,
      DeleteRoleDialogComponent
  ],
  providers: [MessageService, ConfirmationService],
  template: `
    <div class="px-6 py-4 flex flex-col gap-6 h-full w-full max-w-full">
        <!-- Header -->
        <div class="flex justify-between items-center shrink-0">
            <div>
               <h1 class="text-2xl font-bold m-0 text-slate-800">Roles & Permissions</h1>
               <p class="text-slate-500 m-0 mt-1">Configure role templates and map global feature access matrices.</p>
            </div>
            <div>
               <p-button label="Create Role" icon="pi pi-plus" severity="success" (onClick)="openCreateDrawer()"></p-button>
            </div>
        </div>

        <!-- Main Layout Split -->
        <div class="flex flex-col md:flex-row gap-6 flex-1 min-h-0">
            <!-- Left List Panel -->
            <div class="w-full md:w-80 flex-shrink-0 flex flex-col min-h-0 bg-white rounded-lg shadow-sm border border-slate-200 p-4">
                <app-role-list 
                    (edit)="openEditDrawer($event)"
                    (duplicate)="openDuplicateDrawer($event)"
                    (delete)="openDeleteDialog($event)">
                </app-role-list>
            </div>
            
            <!-- Right Details Panel -->
            <div class="flex-1 min-h-0">
                <app-role-details 
                    [role]="selectedRole()" 
                    (onEdit)="openEditDrawer($event)">
                </app-role-details>
            </div>
        </div>
    </div>
    
    <!-- Render Portals -->
    <app-role-form-drawer 
        [(visible)]="drawerVisible" 
        [mode]="drawerMode" 
        [roleToEdit]="activeActionRole">
    </app-role-form-drawer>

    <app-delete-role-dialog 
        [(visible)]="deleteVisible" 
        [role]="activeActionRole">
    </app-delete-role-dialog>

    <p-toast></p-toast>
    <p-confirmdialog [style]="{width: '50vw'}"></p-confirmdialog>
  `
})
export class RolesComponent {
    selectedRole!: Signal<Role | null>;
    
    drawerVisible = false;
    drawerMode: DrawerMode = 'create';
    activeActionRole: Role | null = null;
    deleteVisible = false;

    constructor(private rolesService: RolesService) {
        this.selectedRole = this.rolesService.selectedRole;
    }

    openCreateDrawer() {
        this.activeActionRole = null;
        this.drawerMode = 'create';
        this.drawerVisible = true;
    }

    openEditDrawer(role: Role) {
        this.activeActionRole = role;
        this.drawerMode = 'edit';
        this.drawerVisible = true;
    }
    
    openDuplicateDrawer(role: Role) {
        this.activeActionRole = role;
        this.drawerMode = 'duplicate';
        this.drawerVisible = true;
    }

    openDeleteDialog(role: Role) {
        this.activeActionRole = role;
        this.deleteVisible = true;
    }
}
