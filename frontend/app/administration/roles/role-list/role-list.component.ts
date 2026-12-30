import { Component, Input, Output, EventEmitter, Signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { InputTextModule } from 'primeng/inputtext';
import { Role } from '../roles.model';
import { RoleCardComponent } from '../role-card/role-card.component';
import { RolesService } from '../roles.service';

@Component({
  selector: 'app-role-list',
  standalone: true,
  imports: [CommonModule, InputTextModule, RoleCardComponent],
  template: `
    <div class="flex flex-col h-full gap-4">
      <!-- Search Bar -->
      <span class="p-input-icon-left w-full">
          <i class="pi pi-search"></i>
          <input pInputText type="text" placeholder="Search roles..." class="w-full" (input)="onSearch($event)" />
      </span>

      <!-- Scrollable List -->
      <div class="flex-1 overflow-y-auto flex flex-col gap-3">
          <ng-container *ngIf="filteredRoles().length > 0; else noRoles">
              <app-role-card 
                  *ngFor="let role of filteredRoles()"
                  [role]="role"
                  [selected]="selectedRole()?.id === role.id"
                  (onSelect)="selectRole($event)"
                  (onEdit)="edit.emit($event)"
                  (onDuplicate)="duplicate.emit($event)"
                  (onDelete)="delete.emit($event)">
              </app-role-card>
          </ng-container>
          <ng-template #noRoles>
             <div class="flex flex-col items-center justify-center p-6 text-center border border-dashed border-slate-300 rounded bg-slate-50">
                <i class="pi pi-search text-3xl text-slate-300 mb-2"></i>
                <div class="text-sm font-semibold text-slate-600 mb-1">No roles found</div>
                <div class="text-xs text-slate-400">Try adjusting your search query.</div>
             </div>
          </ng-template>
      </div>
    </div>
  `
})
export class RoleListComponent {
  @Output() edit = new EventEmitter<Role>();
  @Output() duplicate = new EventEmitter<Role>();
  @Output() delete = new EventEmitter<Role>();

  filteredRoles!: Signal<Role[]>;
  selectedRole!: Signal<Role | null>;

  constructor(private rolesService: RolesService) {
      this.filteredRoles = this.rolesService.filteredRoles;
      this.selectedRole = this.rolesService.selectedRole;
  }

  onSearch(event: any) {
      this.rolesService.setSearchQuery(event.target.value);
  }

  selectRole(role: Role) {
      this.rolesService.setSelectedRole(role);
  }
}
