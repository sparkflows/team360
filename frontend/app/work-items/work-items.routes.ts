import { Routes } from '@angular/router';
import { needs } from '../auth/auth.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./work-items.component').then(m => m.WorkItemsComponent),
    children: [
      { path: '', redirectTo: 'list', pathMatch: 'full' },
      { path: 'list', loadComponent: () => import('./work-items-list/work-items-list.component').then(m => m.WorkItemsListComponent) },
      { path: 'wbs-tree', loadComponent: () => import('./wbs-tree/wbs-tree.component').then(m => m.WbsTreeComponent) },
      { path: 'item/:id', loadComponent: () => import('./task-detail/task-detail.component').then(m => m.TaskDetailComponent) },
      { path: 'builds', loadComponent: () => import('./builds/builds-list.component').then(m => m.BuildsListComponent) },
      { path: 'builds/:id', loadComponent: () => import('./builds/build-detail.component').then(m => m.BuildDetailComponent) },
      // The old static "Task Detail" mock had no item to show; keep old links working.
      { path: 'task-detail', redirectTo: 'list', pathMatch: 'full' },
      { path: 'import', canActivate: [needs('create')], loadComponent: () => import('./import/work-item-import.component').then(m => m.WorkItemImportComponent) },
      { path: 'authoring', canActivate: [needs('create')], loadComponent: () => import('./authoring/authoring.component').then(m => m.AuthoringComponent) },
      { path: 'dependencies', loadComponent: () => import('./dependencies/dependencies.component').then(m => m.DependenciesComponent) },
      { path: 'kanban', loadComponent: () => import('./kanban/kanban.component').then(m => m.KanbanComponent) },
      { path: 'timeline', loadComponent: () => import('./timeline/timeline.component').then(m => m.TimelineComponent) },
      { path: 'bulk-assign', canActivate: [needs('assign')], loadComponent: () => import('./bulk-assign/bulk-assign.component').then(m => m.BulkAssignComponent) },
      { path: 'estimation', loadComponent: () => import('./estimation/estimation.component').then(m => m.EstimationComponent) }
    ]
  }
];
