import { Routes } from '@angular/router';
import { MyWorkComponent } from './my-work.component';

export const routes: Routes = [
  {
    path: '',
    component: MyWorkComponent,
    children: [
      { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
      { path: 'dashboard', loadComponent: () => import('./dashboard/dashboard.component').then(m => m.DashboardComponent) },
      { path: 'tasks', loadComponent: () => import('./tasks/tasks.component').then(m => m.TasksComponent) },
      { path: 'focus', loadComponent: () => import('./focus/focus.component').then(m => m.FocusComponent) },
      { path: 'calendar', loadComponent: () => import('./calendar/calendar.component').then(m => m.CalendarComponent) },
      { path: 'regular-jobs', data: { mine: true }, loadComponent: () => import('../company/jobs.component').then(m => m.RegularJobsComponent) },
      { path: 'blocked', loadComponent: () => import('./blocked/blocked.component').then(m => m.BlockedComponent) },
      { path: 'completed', loadComponent: () => import('./completed/completed.component').then(m => m.CompletedComponent) },
      { path: 'activity', loadComponent: () => import('./activity/activity.component').then(m => m.ActivityComponent) }
    ]
  }
];
