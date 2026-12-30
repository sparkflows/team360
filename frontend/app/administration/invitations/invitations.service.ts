import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

const API = `${environment.apiUrl}/invitations`;

export interface InviteInput {
  email: string; firstName?: string | null; lastName?: string | null; team?: string | null; department?: string | null; region?: string | null;
  roleIds?: string[]; roleNames?: string[]; engineerId?: string | null;
}
export interface Invitation {
  id: string; email: string; firstName: string | null; lastName: string | null; team: string | null; department: string | null; region: string | null;
  roles: { id: string; name: string }[]; status: 'Pending' | 'Accepted' | 'Expired' | 'Revoked'; expiresAt: string; invitedByName: string | null;
  createdAt: string; acceptedAt: string | null; engineerId: string | null;
}
export interface CreatedInvite { invitation: Invitation; token: string; }
export interface BulkRow { row: number; email: string | null; errors: string[]; created: CreatedInvite | null; }
export interface BulkResult { ok: boolean; created: number; rows: BulkRow[]; }
/** A ready-to-share link for one person. */
export interface InviteLink { email: string; name: string; link: string; expiresAt: string; }

export function toLink(c: CreatedInvite): InviteLink {
  const i = c.invitation;
  return { email: i.email, name: [i.firstName, i.lastName].filter(Boolean).join(' '), expiresAt: i.expiresAt,
    link: `${location.origin}/accept-invite?token=${encodeURIComponent(c.token)}` };
}

export function mailtoFor(l: InviteLink, from?: string | null): string {
  const subject = 'Your invitation to Sparkflows';
  const body = `Hi${l.name ? ' ' + l.name.split(' ')[0] : ''},\n\n${from ? from + ' has' : "You've been"} invited you to Sparkflows. ` +
    `Open this link to set your password and sign in:\n\n${l.link}\n\nThe link works once and expires on ${new Date(l.expiresAt).toDateString()}.\n`;
  return `mailto:${encodeURIComponent(l.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Minimal CSV: commas, quoted fields with "" escapes, CRLF or LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { f += '"'; i++; }
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === '\t') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.map(r => r.map(x => x.trim())).filter(r => r.some(x => x));
}

export function csvCell(v: string | null | undefined) {
  const s = v ?? '';
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

@Injectable({ providedIn: 'root' })
export class InvitationsService {
  private http = inject(HttpClient);
  readonly invitations = signal<Invitation[]>([]);

  async refresh() {
    try { this.invitations.set(await firstValueFrom(this.http.get<Invitation[]>(API))); } catch { /* keep the old list */ }
  }
  create(body: InviteInput) { return firstValueFrom(this.http.post<CreatedInvite>(API, body)); }
  bulk(rows: InviteInput[], dryRun: boolean) { return firstValueFrom(this.http.post<BulkResult>(`${API}/bulk`, { rows, dryRun })); }
  regenerate(id: string) { return firstValueFrom(this.http.post<CreatedInvite>(`${API}/${id}/regenerate`, {})); }
  revoke(id: string) { return firstValueFrom(this.http.delete<void>(`${API}/${id}`)); }
  peek(token: string) {
    return firstValueFrom(this.http.get<{ email: string; firstName: string | null; lastName: string | null; invitedByName: string | null; status: string; expiresAt: string }>(`${API}/accept`, { params: { token } }));
  }
  accept(body: { token: string; password: string; firstName: string; lastName: string }) {
    return firstValueFrom(this.http.post<{ token: string; expiresAt: string }>(`${API}/accept`, body));
  }
}
