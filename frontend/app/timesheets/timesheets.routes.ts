import { Routes } from '@angular/router';
import { TimesheetsComponent } from './timesheets.component';

export const routes: Routes = [
  {
    path: '',
    component: TimesheetsComponent,
    children: [
      { path: '', redirectTo: 'my-timesheet', pathMatch: 'full' },
      { path: 'my-timesheet', loadComponent: () => import('./my-timesheet/my-timesheet.component').then(m => m.MyTimesheetComponent) },
      { path: 'timer', loadComponent: () => import('./timer/timer.component').then(m => m.TimerComponent) },
      { path: 'weekly', loadComponent: () => import('./weekly/weekly.component').then(m => m.WeeklyComponent) },
      { path: 'leave', loadComponent: () => import('../organization/calendars/leave-page.component').then(m => m.LeavePageComponent) },
      { path: 'submit', loadComponent: () => import('./submit/submit.component').then(m => m.SubmitComponent) },
      { path: 'history', loadComponent: () => import('./history/history.component').then(m => m.HistoryComponent) },
      { path: 'manager-approval', loadComponent: () => import('./manager-approval/manager-approval.component').then(m => m.ManagerApprovalComponent) },
      { path: 'team-overview', loadComponent: () => import('./team-overview/team-overview.component').then(m => m.TeamOverviewComponent) },
      { path: 'exceptions', loadComponent: () => import('./exceptions/exceptions.component').then(m => m.ExceptionsComponent) }
    ]
  }
];
