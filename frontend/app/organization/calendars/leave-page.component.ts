import { Component } from '@angular/core';
import { RouterModule } from '@angular/router';
import { LeavePanelComponent } from './leave-panel.component';

/** /leave: the personal leave panel on its own page (sidebar "Leave", with the approvals badge). */
@Component({
  selector: 'app-leave-page',
  standalone: true,
  imports: [RouterModule, LeavePanelComponent],
  template: `
  <div class="bg-slate-50 flex flex-col p-6 pb-32 font-sans text-slate-800 tracking-tight">
    <div class="flex justify-between items-start gap-4 flex-wrap">
      <div>
        <h1 class="text-[26px] font-bold tracking-tight m-0">Leave</h1>
        <p class="text-sm text-slate-500 mt-1 mb-0 max-w-3xl">Request time off, approve other people's requests, and see who's out. Approved leave shows on your timesheet as leave time and comes off capacity: whole days, or part of a day (in late, a personal break) in hours and minutes.</p>
      </div>
      <a routerLink="/calendars" class="px-3 py-2 rounded-md border border-slate-200 bg-white text-[12px] font-bold text-slate-600 hover:bg-slate-50"><i class="pi pi-calendar text-[11px]"></i> Holidays &amp; closures</a>
    </div>
    <app-leave-panel></app-leave-panel>
  </div>
  `
})
export class LeavePageComponent {}
