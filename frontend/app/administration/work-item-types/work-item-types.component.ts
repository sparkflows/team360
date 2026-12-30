import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterModule } from '@angular/router';
import { WorkItemsService } from '../../work-items/work-items.service';
import { CommonModule } from '@angular/common';
import { TableModule } from 'primeng/table';
import { ButtonModule } from 'primeng/button';
import { WorkItemTypesService } from './work-item-types.service';
import { WorkItemTypeDrawerComponent } from './work-item-type-drawer.component';

@Component({
  selector: 'app-admin-work-items',
  standalone: true,
  imports: [CommonModule, TableModule, ButtonModule, RouterModule, WorkItemTypeDrawerComponent],
  template: `
    <div class="px-6 py-4 relative h-full">
      <div class="flex justify-between items-center mb-6">
        <div>
          <h1 class="text-2xl font-bold m-0 text-slate-800">Work Item Types</h1>
          <p class="text-slate-500 m-0">Extra work item types (Task, Story and Bug are always available). They appear in every work item type picker.</p>
        </div>
        <p-button label="Add Item Type" icon="pi pi-plus" (onClick)="openCreate()"></p-button>
      </div>

      <div class="card p-4 border border-slate-200 rounded-lg bg-white grid grid-cols-1 md:grid-cols-3 lg:grid-cols-4 gap-4">
        <div *ngFor="let item of service.itemTypes()" class="p-4 border border-slate-200 rounded hover:shadow-sm cursor-pointer transition-shadow">
          <div class="flex items-center gap-3 mb-2">
            <div class="w-10 h-10 rounded bg-indigo-50 text-primary flex items-center justify-center">
              <i [class]="'text-xl pi ' + item.icon"></i>
            </div>
            <div>
              <h3 class="m-0 font-bold text-slate-800">{{item.name}}</h3>
              <span class="text-xs text-slate-500 uppercase font-mono">{{item.code}}</span>
            </div>
          </div>
          <p class="text-sm text-slate-600 m-0 mb-3">{{item.description}}</p>
          <div class="flex justify-between items-center border-t border-slate-100 pt-3">
             <span class="text-xs text-slate-500"><strong>{{ usage()[item.name] ?? 0 }}</strong> work {{ (usage()[item.name] ?? 0) === 1 ? 'item' : 'items' }} · <a routerLink="/administration/workflows" class="text-indigo-600 hover:underline">work item workflow</a></span>
             <i class="pi pi-pencil text-slate-400 hover:text-slate-600 cursor-pointer" (click)="openEdit(item)"></i>
          </div>
        </div>
      </div>
    </div>
    
    <app-work-item-type-drawer [(visible)]="drawerVisible" [item]="selectedItem" (reload)="service.loadItemTypes()"></app-work-item-type-drawer>
  `
})
export class WorkItemTypesComponent implements OnInit {
    service = inject(WorkItemTypesService);
    drawerVisible = false;
    selectedItem: any | null = null;

    private workItems = inject(WorkItemsService);
    /** Work items per type name. */
    usage = signal<Record<string, number>>({});

    ngOnInit() {
        this.service.loadItemTypes();
        this.workItems.list().then(items => {
            const m: Record<string, number> = {};
            for (const i of items) m[i.type] = (m[i.type] ?? 0) + 1;
            this.usage.set(m);
        }).catch(() => {});
    }
    
    openCreate() {
        this.selectedItem = null;
        this.drawerVisible = true;
    }
    
    openEdit(item: any) {
        this.selectedItem = item;
        this.drawerVisible = true;
    }
}
