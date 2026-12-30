import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Action, AuthService, moduleOf } from './auth.service';

/**
 * Pages need a session, and the active role must be allowed to view the page's module (Roles & Permissions → View).
 * The server checks the session on every call; this keeps people out of pages their role doesn't include.
 */
export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.isLoggedIn()) return router.createUrlTree(['/login'], { queryParams: state.url && state.url !== '/' ? { returnUrl: state.url } : {} });
  const me = await auth.me();
  if (me && !auth.canView(state.url, me)) return router.createUrlTree(['/no-access'], { queryParams: { page: state.url } });
  return true;
};

/** "/" → the active role's home page. */
export const homeGuard: CanActivateFn = async () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.isLoggedIn()) return router.createUrlTree(['/login']);
  return router.parseUrl(auth.home(await auth.me()));
};

/**
 * For pages that only make sense if you can change things (create / edit / import pages): the active role needs this
 * action on the page's module (or on `module` when given). The server refuses the calls anyway; this avoids a form
 * that can't be saved.
 */
export function needs(action: Action, module?: string): CanActivateFn {
  return async (_route, state) => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const me = await auth.me();
    const m = module ?? moduleOf(state.url);
    if (me && m && !auth.can(m, action, me)) return router.createUrlTree(['/no-access'], { queryParams: { page: state.url, action } });
    return true;
  };
}

/** A project's Budget & Spend page; roles that can't see budgets get the project's Overview. */
export const seesBudgets: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const me = await auth.me();
  return !me || me.canSeeBudgets ? true : router.parseUrl(state.url.replace(/\/budget(?=$|[?#])/, '/overview'));
};
