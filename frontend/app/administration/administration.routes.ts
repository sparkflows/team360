import { Routes } from '@angular/router';

export const routes: Routes = [
  { 
    path: '', 
    loadComponent: () => import('./admin-layout/admin-layout.component').then(c => c.AdminLayoutComponent),
    children: [
      { path: '', loadComponent: () => import('./dashboard/dashboard.component').then(c => c.DashboardComponent) },
      { path: 'users', loadComponent: () => import('./users/users.component').then(c => c.UsersComponent) },
      { path: 'roles', loadComponent: () => import('./roles/roles.component').then(c => c.RolesComponent) },
      { path: 'workflows', loadComponent: () => import('./workflows/workflows.component').then(c => c.WorkflowsComponent) },
      { path: 'statuses', loadComponent: () => import('./statuses/statuses.component').then(c => c.StatusesComponent) },
      { path: 'general-activities', loadComponent: () => import('./general-activities/general-activities.component').then(c => c.GeneralActivitiesComponent) },
      { path: 'work-activities', loadComponent: () => import('./work-activities/work-activities.component').then(c => c.WorkActivitiesComponent) },
      { path: 'work-item-types', loadComponent: () => import('./work-item-types/work-item-types.component').then(c => c.WorkItemTypesComponent) },
      { path: 'skills', loadComponent: () => import('./skills/skills.component').then(c => c.SkillsComponent) },
      { path: 'calendars', loadComponent: () => import('./calendars/calendars.component').then(c => c.CalendarsComponent) },
      { path: 'policies', loadComponent: () => import('./policies/policies.component').then(c => c.PoliciesComponent) },
      { path: 'notifications', loadComponent: () => import('./notifications/notifications.component').then(c => c.NotificationsComponent) },
      { path: 'ai-providers', loadComponent: () => import('./ai-providers/ai-providers.component').then(c => c.AiProvidersComponent) }
    ]
  }
];
