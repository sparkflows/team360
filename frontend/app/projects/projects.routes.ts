import { Routes } from '@angular/router';
import { needs, seesBudgets } from '../auth/auth.guard';

// Older mock designs (./project-detail/{plan,risks,reports,requirements,work-items}, ./dummy.components.ts) are
// kept for reference only; the routes below use the real components.
export const routes: Routes = [
  { path: '', loadComponent: () => import('./portfolio/portfolio.component').then(m => m.PortfolioComponent) },
  { path: 'create', canActivate: [needs('create')], loadComponent: () => import('./create/create-project.component').then(m => m.CreateProjectComponent) },
  { path: ':id/edit', canActivate: [needs('edit')], loadComponent: () => import('./create/create-project.component').then(m => m.CreateProjectComponent) },
  {
    path: ':id',
    loadComponent: () => import('./project-detail/project-detail.component').then(m => m.ProjectDetailComponent),
    children: [
      { path: '', redirectTo: 'overview', pathMatch: 'full' },
      { path: 'overview', loadComponent: () => import('./project-detail/overview/overview.component').then(m => m.OverviewComponent) },
      { path: 'requirements', loadComponent: () => import('./project-detail/requirements-list/requirements-list.component').then(m => m.RequirementsListComponent) },
      { path: 'plan', loadComponent: () => import('./project-detail/plan-gantt/plan-gantt.component').then(m => m.PlanGanttComponent) },
      { path: 'work-items', loadComponent: () => import('../work-items/linked-work-items/linked-work-items.component').then(m => m.LinkedWorkItemsComponent), data: { scope: 'project' } },
      { path: 'comments', loadComponent: () => import('./project-detail/comments/project-comments.component').then(m => m.ProjectCommentsComponent) },
      { path: 'milestones', loadComponent: () => import('./project-detail/milestones/milestones.component').then(m => m.MilestonesComponent) },
      { path: 'budget', canActivate: [seesBudgets], loadComponent: () => import('./project-detail/budget/budget.component').then(m => m.BudgetComponent) },
      { path: 'capacity', loadComponent: () => import('./project-detail/capacity/capacity.component').then(m => m.CapacityComponent) },
      { path: 'risks', loadComponent: () => import('./project-detail/risk-register/risk-register.component').then(m => m.RiskRegisterComponent) },
      { path: 'reports', loadComponent: () => import('./project-detail/project-reports/project-reports.component').then(m => m.ProjectReportsComponent) },
      { path: 'audit', loadComponent: () => import('./project-detail/activity/activity.component').then(m => m.ActivityComponent) }
    ]
  }
];
