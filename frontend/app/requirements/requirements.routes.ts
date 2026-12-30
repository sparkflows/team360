import { Routes } from '@angular/router';
import { needs } from '../auth/auth.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./requirements.component').then(m => m.RequirementsComponent)
  },
  {
    path: 'create', canActivate: [needs('create')],
    loadComponent: () => import('./create-requirement/create-requirement.component').then(m => m.CreateRequirementComponent)
  },
  {
    path: 'ai-capture', canActivate: [needs('create', 'Requirements')],
    loadComponent: () => import('./ai-capture/ai-capture.component').then(m => m.AiCaptureComponent)
  },
  {
    path: 'import', canActivate: [needs('create')],
    loadComponent: () => import('./import/requirement-import.component').then(m => m.RequirementImportComponent)
  },
  {
    path: 'import-cases', canActivate: [needs('create')],
    loadComponent: () => import('./case-import/case-import.component').then(m => m.CaseImportComponent)
  },
  {
    path: ':id/edit', canActivate: [needs('edit')],
    loadComponent: () => import('./create-requirement/create-requirement.component').then(m => m.CreateRequirementComponent)
  },
  {
    // The old mock tabs (req-ac, req-wbs) remain in ./req-detail/ as design reference for when
    // acceptance-criteria verification and work items get a backend.
    path: ':id',
    loadComponent: () => import('./req-detail/req-detail.component').then(m => m.ReqDetailComponent),
    children: [
      { path: '', redirectTo: 'overview', pathMatch: 'full' },
      { path: 'overview', loadComponent: () => import('./req-detail/req-overview/req-overview.component').then(m => m.ReqOverviewComponent) },
      { path: 'history', loadComponent: () => import('./req-detail/req-history/req-history.component').then(m => m.ReqHistoryComponent) },
      { path: 'wbs', loadComponent: () => import('../work-items/linked-work-items/linked-work-items.component').then(m => m.LinkedWorkItemsComponent), data: { scope: 'requirement' } }
    ]
  }
];
