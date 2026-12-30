import { Component, Input, Output, EventEmitter, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Role } from '../roles.model';
import { MenuModule } from 'primeng/menu';
import { MenuItem } from 'primeng/api';
import { ButtonModule } from 'primeng/button';

@Component({
  selector: 'app-role-card',
  standalone: true,
  imports: [CommonModule, MenuModule, ButtonModule],
  template: `
    <div 
        class="border rounded-lg p-4 cursor-pointer transition-colors border-slate-200 bg-white"
        [class.border-primary]="selected"
        [class.bg-indigo-50]="selected"
        [class.hover:border-slate-300]="!selected"
        (click)="onSelect.emit(role)">
        
        <div class="flex justify-between items-start">
           <h3 class="font-bold text-slate-800 m-0 leading-tight">{{role.name}}</h3>
           <p-button icon="pi pi-ellipsis-v" styleClass="p-button-rounded p-button-text p-button-sm p-0 w-6 h-6 text-slate-400" (onClick)="menu.toggle($event); $event.stopPropagation();"></p-button>
           <p-menu #menu [model]="menuItems" [popup]="true" appendTo="body"></p-menu>
        </div>
        
        <p class="text-xs text-slate-500 m-0 mt-1 pb-3">{{ role.description }}</p>
        
        <div class="flex items-center justify-between mt-auto">
            <div class="flex items-center gap-1 text-slate-500 text-xs">
               <i class="pi pi-users"></i> {{role.userCount}}
            </div>
            <div class="flex items-center gap-1 text-slate-500 text-xs">
               <i class="pi pi-check-square"></i> {{activePerms}} perms
            </div>
        </div>
    </div>
  `
})
export class RoleCardComponent {
  @Input() role!: Role;
  @Input() selected = false;
  
  @Output() onSelect = new EventEmitter<Role>();
  @Output() onEdit = new EventEmitter<Role>();
  @Output() onDuplicate = new EventEmitter<Role>();
  @Output() onDelete = new EventEmitter<Role>();

  get activePerms(): number {
    return this.role.permissions.reduce((acc, p) => 
        acc + (p.view?1:0) + (p.create?1:0) + (p.edit?1:0) + (p.delete?1:0) + (p.assign?1:0) + (p.approve?1:0), 0
    );
  }

  get menuItems(): MenuItem[] {
    return [
      {
        label: 'Edit Role',
        icon: 'pi pi-pencil',
        command: (event: any) => { event.originalEvent?.stopPropagation(); this.onEdit.emit(this.role); }
      },
      {
        label: 'Duplicate Role',
        icon: 'pi pi-copy',
        command: (event: any) => { event.originalEvent?.stopPropagation(); this.onDuplicate.emit(this.role); }
      },
      {
        label: 'Delete Role',
        icon: 'pi pi-trash',
        disabled: this.role.type === 'System Role',
        tooltipOptions: { tooltipLabel: this.role.type === 'System Role' ? 'System roles cannot be deleted.' : '', tooltipPosition: 'top' },
        command: (event: any) => { event.originalEvent?.stopPropagation(); this.onDelete.emit(this.role); }
      }
    ];
  }
}
