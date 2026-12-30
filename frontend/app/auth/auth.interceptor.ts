import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth.service';
import { environment } from '../../environments/environment';

const API_ORIGIN = environment.apiUrl;

/**
 * Sends the session token to our API (never to other origins). If the API answers 401 the session is gone (expired,
 * signed out elsewhere, password changed, account deactivated): forget it and go to the login page.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  let token: string | null = null;
  try { token = localStorage.getItem('auth_token'); } catch { /* storage unavailable */ }
  const ours = req.url.startsWith(API_ORIGIN);
  const authCall = req.url.includes('/api/auth/login') || req.url.includes('/api/auth/google') || req.url.includes('/api/auth/logout');
  const sent = token && ours && !req.headers.has('Authorization') ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
  return next(sent).pipe(catchError((err: unknown) => {
    if (ours && !authCall && err instanceof HttpErrorResponse && err.status === 401 && auth.isLoggedIn()) {
      auth.clear();
      // The router may still be mid-navigation (router.url not updated yet); the address bar is the page being opened.
      const here = typeof location !== 'undefined' ? location.pathname + location.search : router.url;
      router.navigate(['/login'], { queryParams: here && !here.startsWith('/login') ? { returnUrl: here, expired: 1 } : { expired: 1 } });
    }
    return throwError(() => err);
  }));
};
