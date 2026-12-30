import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { Skill, SkillsService } from '../../organization/skills/skills.service';
import { errorMessage } from '../../my-work/my-work-format';

/** Administration view of the real skills catalog; editing lives on the Skills Matrix → Skill catalog tab. */
@Component({
  selector: 'app-admin-skills',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  template: `
    <div class="px-6 py-4 font-sans text-slate-800">
      <div class="flex justify-between items-center mb-6">
        <div>
          <h1 class="text-2xl font-bold m-0">Skills</h1>
          <p class="text-slate-500 m-0 text-sm">The competencies people are rated on in the Skills Matrix. Skills match project tech tags by name.</p>
        </div>
        <a routerLink="/skills-matrix" [queryParams]="{ tab: 'catalog' }" class="px-3 py-2 rounded-md bg-indigo-600 text-white text-[13px] font-bold hover:bg-indigo-700"><i class="pi pi-pencil text-[11px]"></i> Add or edit skills</a>
      </div>
      <div class="p-4 border border-slate-200 rounded-lg bg-white">
        <input [ngModel]="q()" (ngModelChange)="q.set($event)" placeholder="Search skills..." class="mb-4 px-3 py-1.5 border border-slate-200 rounded-md w-64 text-sm">
        @if (loading()) {
          <p class="py-8 text-center text-slate-400"><i class="pi pi-spin pi-spinner"></i></p>
        } @else if (error()) {
          <p class="py-8 text-center text-red-600 text-sm">{{ error() }}</p>
        } @else {
          <table class="w-full text-sm">
            <thead><tr class="text-left text-[11px] font-bold text-slate-400 uppercase border-b border-slate-100">
              <th class="py-2">Skill</th><th>Category</th><th>People rated</th><th>Proficient (3+)</th><th>Active</th></tr></thead>
            <tbody class="divide-y divide-slate-100">
              @for (s of shown(); track s.id) {
                <tr><td class="py-2 font-bold">{{ s.name }}<div class="text-[11px] text-slate-400 font-normal">{{ s.description }}</div></td>
                  <td>{{ s.category || '—' }}</td><td>{{ s.rated }}</td><td>{{ s.proficient }}</td>
                  <td>@if (s.active) { <i class="pi pi-check text-green-500"></i> } @else { <span class="text-slate-400 text-xs">inactive</span> }</td></tr>
              } @empty {
                <tr><td colspan="5" class="py-8 text-center text-slate-400">{{ skills().length ? 'No skills match.' : 'No skills yet.' }}</td></tr>
              }
            </tbody>
          </table>
        }
      </div>
    </div>
  `
})
export class SkillsComponent implements OnInit {
  private service = inject(SkillsService);
  skills = signal<Skill[]>([]);
  q = signal('');
  loading = signal(true);
  error = signal<string | null>(null);
  shown = computed(() => this.skills().filter(s => !this.q().trim() || s.name.toLowerCase().includes(this.q().trim().toLowerCase())
    || (s.category ?? '').toLowerCase().includes(this.q().trim().toLowerCase())));

  async ngOnInit() {
    try { this.skills.set(await this.service.catalog()); }
    catch (err) { this.error.set(errorMessage(err, 'Could not load skills.')); }
    finally { this.loading.set(false); }
  }
}
