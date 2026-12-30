import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';

export interface AdminAccessStatus { signedIn: boolean; isAdmin: boolean; holdsAdmin: boolean; enforced: boolean; admins: string[]; activeRole: string | null; }

/** Whether the signed-in user may change Administration settings (server rule: AdminAccess). */
@Injectable({ providedIn: 'root' })
export class AdminAccessService {
  private http = inject(HttpClient);
  readonly status = signal<AdminAccessStatus | null>(null);

  /** True until the server says otherwise, so buttons don't flash disabled while loading. */
  canEdit() { return this.status()?.isAdmin ?? true; }

  async refresh() {
    try { this.status.set(await firstValueFrom(this.http.get<AdminAccessStatus>(`${environment.apiUrl}/admin/access`))); }
    catch { /* keep the last known value */ }
  }
}
