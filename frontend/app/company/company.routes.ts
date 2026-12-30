import { Routes } from '@angular/router';
import { needs } from '../auth/auth.guard';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./company.component').then(m => m.CompanyComponent),
    children: [
      { path: '', redirectTo: 'overview', pathMatch: 'full' },
      { path: 'overview', loadComponent: () => import('./overview.component').then(m => m.CompanyOverviewComponent) },
      { path: 'plan', loadComponent: () => import('./plan.component').then(m => m.WeeklyPlanComponent) },
      { path: 'projects', loadComponent: () => import('./projects-board.component').then(m => m.ProjectsBoardComponent) },
      { path: 'jobs', loadComponent: () => import('./jobs.component').then(m => m.RegularJobsComponent) },
      { path: 'import', canActivate: [needs('create')], loadComponent: () => import('./import.component').then(m => m.TrackerImportComponent) }
    ]
  }
];
