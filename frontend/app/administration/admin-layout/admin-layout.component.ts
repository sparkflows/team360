import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { AdminAccessService } from '../admin-access.service';

@Component({
  selector: 'app-admin-layout',
  standalone: true,
  imports: [CommonModule, RouterModule],
  template: `
    <div class="flex flex-col h-full">
      <!-- Top Breadcrumb -->
      <div class="px-6 pt-4 pb-2 border-b border-slate-200 bg-white sticky top-0 z-10">
        <div class="text-sm text-slate-500 mb-2 font-medium">Sparkflows / <span class="text-slate-700">Administration</span></div>
        
        <!-- Admin Tab Navigation -->
        <div class="flex gap-6 overflow-x-auto text-sm font-semibold mt-2">
           <a routerLink="/administration" routerLinkActive="text-primary border-b-2 border-primary" [routerLinkActiveOptions]="{exact: true}" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Dashboard</a>
           <a routerLink="/administration/users" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Users</a>
           <a routerLink="/administration/roles" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Roles & Permissions</a>
           <a routerLink="/administration/workflows" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Workflows</a>
           <a routerLink="/administration/statuses" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Statuses</a>
           <a routerLink="/administration/work-item-types" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Work Item Types</a>
           <a routerLink="/administration/general-activities" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">General Activities</a>
           <a routerLink="/administration/work-activities" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Timesheet Activities</a>
           <a routerLink="/administration/skills" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Skills</a>
           <a routerLink="/administration/calendars" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Calendars</a>
           <a routerLink="/administration/policies" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Policies</a>
           <a routerLink="/administration/notifications" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">Notifications</a>
           <a routerLink="/administration/ai-providers" routerLinkActive="text-primary border-b-2 border-primary" class="pb-3 px-1 text-slate-600 hover:text-primary transition-colors cursor-pointer whitespace-nowrap">AI Providers</a>
        </div>
      </div>

      @if (access.status(); as a) {
        @if (!a.enforced) {
          <div class="mx-6 mt-3 px-4 py-2 rounded-lg border border-amber-200 bg-amber-50 text-[12px] text-amber-900">
            <i class="pi pi-exclamation-triangle mr-1"></i><strong>No administrator yet:</strong> anyone signed in can change these settings.
            Give a role Administration create/edit/delete permission and assign it to someone. From then on only they can.
          </div>
        } @else if (!a.isAdmin && a.holdsAdmin) {
          <div class="mx-6 mt-3 px-4 py-2 rounded-lg border border-amber-200 bg-amber-50 text-[12px] text-amber-900">
            <i class="pi pi-user-edit mr-1"></i>You're acting as <strong>{{ a.activeRole }}</strong>. Switch to your administrator role (sidebar, "Acting as") to change these settings.
          </div>
        } @else if (!a.isAdmin) {
          <div class="mx-6 mt-3 px-4 py-2 rounded-lg border border-slate-200 bg-slate-50 text-[12px] text-slate-700">
            <i class="pi pi-lock mr-1"></i>You can view these settings, but only administrators can change them ({{ a.admins.join(', ') }}).
          </div>
        }
      }

      <!-- Module Content -->
      <div class="flex-1 overflow-y-auto">
        <router-outlet></router-outlet>
      </div>
    </div>
  `
})
export class AdminLayoutComponent implements OnInit {
  access = inject(AdminAccessService);
  private router = inject(Router);

  ngOnInit() {
    this.access.refresh();
    // Role changes made on these pages can change who's an admin: re-check on every admin navigation.
    this.router.events.subscribe(e => { if (e instanceof NavigationEnd && e.urlAfterRedirects.startsWith('/administration')) this.access.refresh(); });
  }
}
