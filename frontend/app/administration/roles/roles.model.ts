export interface Permission {
  module: string;
  view: boolean;
  create: boolean;
  edit: boolean;
  delete: boolean;
  assign: boolean;
  approve: boolean;
}

export interface Role {
  id: string;
  name: string;
  description: string;
  type: 'System Role' | 'Custom Role';
  status: 'Active' | 'Inactive';
  /** Computed by the server from user assignments. */
  userCount: number;
  permissions: Permission[];
  /** Where people land after signing in or switching to this role. */
  homePage?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Approve has no effect here: the person's manager or an administrator approves. */
export const MANAGER_APPROVED = ['Timesheets', 'Leave'];

/**
 * The app's sections. Enforced for the role someone is acting as: View = the page shows in the sidebar and opens;
 * Administration create/edit/delete = administrator; Timesheets and leave are approved by the
 * person's manager, not by role (MANAGER_APPROVED); Approve on Company Tracker = is told about jobs that stay missed and gets the weekly summary email.
 */
export const MODULES = [
  'Dashboard', 'Company Tracker', 'Projects', 'Requirements', 'Work Items', 'My Work', 'Timesheets', 'Leave',
  'Companies', 'Departments', 'Teams', 'Employees', 'Skills Matrix', 'Calendars', 'Capacity', 'Reports',
  'AI Capture', 'Administration'
];

/** Pages a role can land on after sign-in / switching. */
export const HOME_PAGES: { path: string; label: string; module: string }[] = [
  { path: '/dashboard', label: 'Dashboard', module: 'Dashboard' },
  { path: '/company', label: 'Company overview', module: 'Company Tracker' },
  { path: '/my-work', label: 'My Work', module: 'My Work' },
  { path: '/projects', label: 'Projects', module: 'Projects' },
  { path: '/requirements', label: 'Requirements', module: 'Requirements' },
  { path: '/work-items', label: 'Work Items', module: 'Work Items' },
  { path: '/timesheets/manager-approval', label: 'Timesheet approvals', module: 'Timesheets' },
  { path: '/timesheets', label: 'My timesheet', module: 'Timesheets' },
  { path: '/leave', label: 'Leave', module: 'Leave' },
  { path: '/capacity', label: 'Capacity', module: 'Capacity' },
  { path: '/reports', label: 'Reports', module: 'Reports' },
  { path: '/administration', label: 'Administration', module: 'Administration' }
];

export const ADMIN_MODULE = 'Administration';

/** Same rule as the server (AdminAccess). */
export function isAdminRole(r: Pick<Role, 'status' | 'permissions'> | null | undefined) {
  return !!r && r.status !== 'Inactive' && !!r.permissions?.some(p => p.module === ADMIN_MODULE && (p.create || p.edit || p.delete));
}

/** One row per current module, keeping saved values and dropping modules that no longer exist. */
export function normalizePermissions(saved: Permission[] | null | undefined): Permission[] {
  return MODULES.map(module => {
    const s = saved?.find(p => p.module === module || (module === 'AI Capture' && p.module === 'AI Assistant'));
    return { module, view: !!s?.view, create: !!s?.create, edit: !!s?.edit, delete: !!s?.delete, assign: !!s?.assign, approve: !!s?.approve };
  });
}
