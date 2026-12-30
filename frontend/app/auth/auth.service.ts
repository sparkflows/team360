import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

const API = `${environment.apiUrl}/auth`;
const TOKEN_KEY = 'auth_token';
/** Set when someone signs out on purpose, so Google doesn't sign them straight back in. */
const SIGNED_OUT_KEY = 'signed_out';

export interface RoleRef { id: string; name: string; }
export interface CurrentUser {
  id: string; name: string; email: string;
  /** All the user's active roles, and the one they're acting as (null when they have no role). */
  roles: RoleRef[]; activeRole: (RoleRef & { homePage: string }) | null;
  /** Modules (Roles & Permissions names) the active role may view. */
  modules: string[];
  /** Acting as an administrator right now; holdsAdmin = has an admin role at all. */
  isAdmin: boolean; holdsAdmin: boolean;
  canApproveTimesheets: boolean; canApproveLeave: boolean;
  /** Approvers and admins see everyone's timesheets, team leads their team's; others only their own. */
  canSeeOthersTimesheets: boolean;
  /** Roles that open Reports or change projects; others get projects without budget and spending. */
  canSeeBudgets: boolean;
  /** Leads, managers and leadership see everyone's logged hours; for others the server sends only their own. */
  canSeeAllHours: boolean;
  /** Acting as a team lead (role has Assign on Work Items) or administrator: may import test cases. */
  canLead: boolean;
  /** People they may move work between (team leads: their own team); null = everyone. */
  reassignWithin: string[] | null;
  /** Module → actions (view, create, edit, delete, assign, approve) the active role may take. The server enforces the same. */
  permissions: Record<string, string[]>;
  /** False for people who only sign in with Google. */
  hasPassword: boolean;
  /** Email is set up and the login is an email address; and whether they want notifications by email. */
  emailAvailable: boolean; emailNotifications: boolean;
  defaultPassword: boolean;
}
export type Action = 'view' | 'create' | 'edit' | 'delete' | 'assign' | 'approve';
interface LoginResponse { token: string; expiresAt: string; }

/** Which module a page belongs to (first path segment), for page access by role. Unlisted pages are always open. */
export const MODULE_OF_PATH: Record<string, string> = {
  dashboard: 'Dashboard', company: 'Company Tracker', projects: 'Projects', requirements: 'Requirements', 'work-items': 'Work Items', 'my-work': 'My Work',
  timesheets: 'Timesheets', leave: 'Leave', companies: 'Companies', departments: 'Departments', teams: 'Teams', employees: 'Employees',
  'skills-matrix': 'Skills Matrix', calendars: 'Calendars', capacity: 'Capacity', reports: 'Reports', administration: 'Administration'
};
export function moduleOf(url: string): string | null {
  const path = url.split('?')[0].replace(/^\/+/, '');
  if (path.startsWith('requirements/ai-capture')) return 'AI Capture';
  return MODULE_OF_PATH[path.split('/')[0]] ?? null;
}

/** Sign-in state. The server holds the session; the browser keeps only the opaque bearer token. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);

  /** Who's signed in (null until known or when signed out). */
  readonly user = signal<CurrentUser | null>(null);
  private mePromise: Promise<CurrentUser | null> | null = null;

  async login(payload: { email: string; password: string; remember?: boolean }, returnUrl = ''): Promise<void> {
    await this.enter(await firstValueFrom(this.http.post<LoginResponse>(`${API}/login`, payload)), returnUrl);
  }

  /** Exchange the ID token from "Sign in with Google" for a session. */
  async loginWithGoogle(credential: string, remember: boolean, returnUrl = ''): Promise<void> {
    await this.enter(await firstValueFrom(this.http.post<LoginResponse>(`${API}/google`, { credential, remember })), returnUrl);
  }

  /** OAuth client id for the Google button; empty when Google sign-in is off. */
  async googleClientId(): Promise<string> {
    return (await firstValueFrom(this.http.get<{ googleClientId: string }>(`${API}/config`))).googleClientId;
  }

  signedOutOnPurpose(): boolean {
    try { return !!localStorage.getItem(SIGNED_OUT_KEY); } catch { return true; }
  }

  private async enter(res: LoginResponse, returnUrl: string): Promise<void> {
    try { localStorage.setItem(TOKEN_KEY, res.token); localStorage.removeItem(SIGNED_OUT_KEY); } catch { /* storage blocked */ }
    const me = await this.refreshMe();
    const wanted = returnUrl && returnUrl.startsWith('/') && !returnUrl.startsWith('/login') && returnUrl !== '/' ? returnUrl : '';
    this.router.navigateByUrl(wanted && this.canView(wanted, me) ? wanted : this.home(me));
  }

  /** Sign in with the session returned when an invitation is accepted, then go to the new user's home page. */
  async startSession(token: string): Promise<void> {
    try { localStorage.setItem(TOKEN_KEY, token); } catch { /* storage blocked */ }
    const me = await this.refreshMe();
    await this.router.navigateByUrl(this.home(me));
  }

  /** Switch the role you're acting as, then go to that role's home page. */
  async switchRole(roleId: string): Promise<void> {
    const me = await firstValueFrom(this.http.post<CurrentUser>(`${API}/active-role`, { roleId }));
    this.user.set(me);
    this.mePromise = Promise.resolve(me);
    await this.router.navigateByUrl(this.home(me));
  }

  home(me: CurrentUser | null = this.user()) {
    if (me && !me.activeRole && !me.modules.length) return '/no-access';   // waiting for a role
    const h = me?.activeRole?.homePage;
    return h && this.canView(h, me) ? h : (me?.modules.includes('Dashboard') ? '/dashboard' : me?.modules.includes('My Work') ? '/my-work' : '/account');
  }

  /** Can the active role open this page? Pages outside the module map (account, no-access) are always open. */
  canView(url: string, me: CurrentUser | null = this.user()) {
    const m = moduleOf(url);
    return !m || !me || me.modules.includes(m);
  }

  /** May the active role see project budgets and spending? */
  seesBudgets() { return !!this.user()?.canSeeBudgets; }

  /** Are logged hours everyone's? If not, every `loggedHours` the server sends is this person's own: label it so. */
  seesAllHours() { return !!this.user()?.canSeeAllHours; }

  /** May work be moved from or to this person? Nobody (unassigned) is always fine. Mirrors the server rule. */
  canReassign(userId: string | null | undefined): boolean {
    const team = this.user()?.reassignWithin;
    return !userId || !team || team.includes(userId);
  }

  /** May the active role take this action in at least one of these modules? (Use it to hide buttons the server would refuse.) */
  can(module: string | string[], action: Action, me: CurrentUser | null = this.user()): boolean {
    if (!me) return false;
    return (Array.isArray(module) ? module : [module]).some(m => me.permissions?.[m]?.includes(action) ?? false);
  }

  /**
   * May the caller move this work item's status? Work Items edit, or — on an item assigned to them (or that they've
   * joined, when `member` is known) — My Work edit. Mirrors the server rule.
   */
  canChangeStatus(item: { assigneeId?: string | null } | null | undefined, member = false): boolean {
    if (this.can('Work Items', 'edit')) return true;
    const me = this.user();
    return !!me && !!item && (item.assigneeId === me.id || member) && this.can('My Work', 'edit');
  }

  /** Ends the session on the server (best effort) and locally, then goes to the login page. */
  async logout(): Promise<void> {
    try { await firstValueFrom(this.http.post(`${API}/logout`, {})); } catch { /* already gone */ }
    this.clear();
    try { localStorage.setItem(SIGNED_OUT_KEY, '1'); } catch { /* storage blocked */ }
    this.router.navigate(['/login']);
  }

  /** Forget the local session (e.g. after a 401). */
  clear() {
    try { localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ }
    this.user.set(null);
    this.mePromise = null;
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<number> {
    const r = await firstValueFrom(this.http.post<{ signedOutOtherSessions: number }>(`${API}/password`, { currentPassword, newPassword }));
    await this.refreshMe();
    return r.signedOutOtherSessions;
  }

  async setEmailNotifications(enabled: boolean): Promise<void> {
    await firstValueFrom(this.http.put(`${API}/email-notifications`, { enabled }));
    await this.refreshMe();
  }

  /** Who's signed in (from the server). Cached; null if signed out. */
  me(): Promise<CurrentUser | null> {
    if (!this.isLoggedIn()) return Promise.resolve(null);
    if (!this.mePromise) {
      this.mePromise = firstValueFrom(this.http.get<CurrentUser>(`${API}/me`))
        .then(u => { this.user.set(u); return u; })
        .catch(() => { this.mePromise = null; return null; });
    }
    return this.mePromise;
  }

  refreshMe() { this.mePromise = null; return this.me(); }

  isLoggedIn(): boolean {
    try { return !!localStorage.getItem(TOKEN_KEY); } catch { return false; }
  }
}
