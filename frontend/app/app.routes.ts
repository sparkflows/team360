import { Routes } from '@angular/router';
import { authGuard, homeGuard } from './auth/auth.guard';

export const routes: Routes = [
  { path: '', pathMatch: 'full', canActivate: [homeGuard], children: [] },
  { path: 'no-access', canActivate: [authGuard], loadComponent: () => import('./auth/no-access/no-access.component').then(m => m.NoAccessComponent) },
  { path: 'notifications', canActivate: [authGuard], loadComponent: () => import('./notifications/notifications.component').then(m => m.NotificationsComponent) },
  { path: 'dashboard', canActivate: [authGuard], loadComponent: () => import('./dashboard/dashboard.component').then(m => m.HomeDashboardComponent) },
  { path: 'accept-invite', loadComponent: () => import('./auth/accept-invite/accept-invite.component').then(m => m.AcceptInviteComponent) },
  { path: 'login', loadComponent: () => import('./auth/login/login.component').then(m => m.LoginComponent) },
  { path: 'account', canActivate: [authGuard], loadComponent: () => import('./auth/account/account.component').then(m => m.AccountComponent) },
  { path: 'signup', redirectTo: 'login' },   // public sign-up was removed; old links still land somewhere useful
  { path: 'administration', canActivate: [authGuard], loadChildren: () => import('./administration/administration.routes').then(m => m.routes) },
  { path: 'company', canActivate: [authGuard], loadChildren: () => import('./company/company.routes').then(m => m.routes) },
  { path: 'projects', canActivate: [authGuard], loadChildren: () => import('./projects/projects.routes').then(m => m.routes) },
  { path: 'requirements', canActivate: [authGuard], loadChildren: () => import('./requirements/requirements.routes').then(m => m.routes) },
  { path: 'work-items', canActivate: [authGuard], loadChildren: () => import('./work-items/work-items.routes').then(m => m.routes) },
  { path: 'my-work', canActivate: [authGuard], loadChildren: () => import('./my-work/my-work.routes').then(m => m.routes) },
  { path: 'timesheets', canActivate: [authGuard], loadChildren: () => import('./timesheets/timesheets.routes').then(m => m.routes) },
  { path: 'companies', canActivate: [authGuard], loadComponent: () => import('./organization/companies/companies.component').then(m => m.CompaniesComponent) },
  { path: 'departments', canActivate: [authGuard], loadComponent: () => import('./organization/departments/departments.component').then(m => m.DepartmentsComponent) },
  { path: 'teams', canActivate: [authGuard], loadComponent: () => import('./organization/teams/teams.component').then(m => m.TeamsComponent) },
  { path: 'employees', canActivate: [authGuard], loadComponent: () => import('./organization/employees/employees.component').then(m => m.EmployeesComponent) },
  { path: 'employees/:id', canActivate: [authGuard], loadComponent: () => import('./organization/employees/employee-profile/employee-profile.component').then(m => m.EmployeeProfileComponent) },
  { path: 'skills-matrix', canActivate: [authGuard], loadComponent: () => import('./organization/skills/skills.component').then(m => m.SkillsMatrixComponent) },
  { path: 'leave', canActivate: [authGuard], loadComponent: () => import('./organization/calendars/leave-page.component').then(m => m.LeavePageComponent) },
  { path: 'calendars', canActivate: [authGuard], loadComponent: () => import('./organization/calendars/calendars.component').then(m => m.CalendarsComponent) },
  { path: 'capacity', canActivate: [authGuard], loadComponent: () => import('./organization/capacity/capacity.component').then(m => m.CapacityComponent) },
  { path: 'reports', canActivate: [authGuard], loadComponent: () => import('./organization/reports/reports.component').then(m => m.ReportsComponent) }
];
