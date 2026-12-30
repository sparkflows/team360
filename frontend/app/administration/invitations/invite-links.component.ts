import { Component, Input, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../auth/auth.service';
import { InviteLink, copyText, csvCell, mailtoFor } from './invitations.service';

/** Shows freshly made invitation links: copy, email (opens the mail app), copy all, download as CSV. */
@Component({
  selector: 'app-invite-links',
  standalone: true,
  imports: [CommonModule],
  template: `
  <div class="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
    <div class="flex items-center gap-2 mb-2">
      <i class="pi pi-check-circle text-emerald-600"></i>
      <span class="text-[13px] font-bold text-emerald-900">{{ links.length === 1 ? 'Invitation ready' : links.length + ' invitations ready' }}</span>
      @if (links.length > 1) {
        <button (click)="copyAll()" class="ml-auto px-2 py-1 rounded border border-emerald-300 bg-white text-[11px] font-bold text-emerald-800"><i class="pi pi-copy text-[10px]"></i> {{ copied() === '*' ? 'Copied' : 'Copy all' }}</button>
        <button (click)="download()" class="px-2 py-1 rounded border border-emerald-300 bg-white text-[11px] font-bold text-emerald-800"><i class="pi pi-download text-[10px]"></i> Download CSV</button>
      }
    </div>
    <p class="text-[11px] text-emerald-900/80 m-0 mb-2">Send each person their link. It works once and expires {{ links[0]?.expiresAt | date: 'mediumDate' }}.
      <b>This is the only time the link is shown</b>; if it's lost, use "New link" in the invitations list.</p>
    <div class="flex flex-col gap-1.5 max-h-72 overflow-y-auto">
      @for (l of links; track l.link) {
        <div class="flex items-center gap-2 bg-white rounded-md border border-emerald-100 px-2 py-1.5">
          <div class="w-44 shrink-0 min-w-0">
            <div class="text-[12px] font-bold text-slate-800 truncate">{{ l.name || l.email }}</div>
            @if (l.name) { <div class="text-[10px] text-slate-500 truncate">{{ l.email }}</div> }
          </div>
          <input readonly [value]="l.link" (focus)="$any($event.target).select()" class="flex-1 min-w-0 px-2 py-1 border border-slate-200 rounded text-[11px] font-mono text-slate-600 bg-slate-50">
          <button (click)="copy(l)" class="px-2 py-1 rounded bg-indigo-600 text-white text-[11px] font-bold shrink-0">{{ copied() === l.link ? 'Copied' : 'Copy' }}</button>
          <a [href]="mailto(l)" class="px-2 py-1 rounded border border-slate-200 text-[11px] font-bold text-slate-700 shrink-0 no-underline" title="Opens your email app with the link filled in"><i class="pi pi-envelope text-[10px]"></i> Email</a>
        </div>
      }
    </div>
  </div>
  `
})
export class InviteLinksComponent {
  @Input() links: InviteLink[] = [];
  private auth = inject(AuthService);
  copied = signal<string | null>(null);

  mailto(l: InviteLink) { return mailtoFor(l, this.auth.user()?.name); }
  async copy(l: InviteLink) { if (await copyText(l.link)) this.flash(l.link); }
  async copyAll() { if (await copyText(this.links.map(l => `${l.email}\t${l.link}`).join('\n'))) this.flash('*'); }
  private flash(k: string) { this.copied.set(k); setTimeout(() => this.copied.set(null), 1500); }

  download() {
    const csv = ['email,name,link,expires', ...this.links.map(l => [l.email, l.name, l.link, l.expiresAt].map(csvCell).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'invitations.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
}
