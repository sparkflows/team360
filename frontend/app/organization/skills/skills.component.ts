import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { hours as fmtHours } from '../../my-work/my-work-format';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { LEVELS, Skill, SkillMatrix, SkillPerson, SkillsService, levelClass } from './skills.service';
import { errorMessage } from '../../my-work/my-work-format';

import { AuthService } from '../../auth/auth.service';
type Tab = 'matrix' | 'catalog' | 'gaps';
type Coverage = 'Gap' | 'Single point' | 'Thin' | 'Covered' | 'No demand';

/** Logged hours on a skill's projects that suggest someone should be rated. */
const EVIDENCE_HOURS = 8;

/**
 * Skills matrix over real ratings (1–5 per person and skill). Demand = open work on projects whose tech tags match
 * the skill; evidence = hours each person logged on those projects. Tab and filters live in the URL.
 */
@Component({
  selector: 'app-skills-matrix',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './skills.component.html'
})
export class SkillsMatrixComponent implements OnInit {
  readonly auth = inject(AuthService);
  private skills = inject(SkillsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly LEVELS = LEVELS;
  readonly levelClass = levelClass;
  readonly tabs: { key: Tab; label: string }[] = [
    { key: 'matrix', label: 'Matrix heatmap' }, { key: 'catalog', label: 'Skill catalog' }, { key: 'gaps', label: 'Gap radar' }
  ];

  tab = signal<Tab>('matrix');
  data = signal<SkillMatrix | null>(null);
  loading = signal(true);
  loadError = signal<string | null>(null);
  busy = signal<string | null>(null);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  // filters
  category = signal('');
  team = signal('');
  q = signal('');
  minLevel = signal(0);
  showInactive = signal(false);

  // cell editor
  cell = signal<{ userId: string; skillId: string } | null>(null);
  editNote = signal('');

  // catalog form
  newName = signal('');
  newCategory = signal('');
  newDescription = signal('');
  editingId = signal<string | null>(null);
  editName = signal('');
  editCategory = signal('');
  editDescription = signal('');
  confirmDelete = signal<string | null>(null);

  private ratingMap = computed(() => new Map((this.data()?.ratings ?? []).map(r => [r.userId + '|' + r.skillId, r])));
  private evidenceMap = computed(() => new Map((this.data()?.evidence ?? []).map(e => [e.userId + '|' + e.skillId, e])));
  private demandMap = computed(() => new Map((this.data()?.demand ?? []).map(d => [d.skillId, d])));

  categories = computed(() => [...new Set((this.data()?.skills ?? []).map(s => s.category || 'Uncategorised'))].sort());
  teams = computed(() => [...new Set((this.data()?.people ?? []).map(p => p.team || p.department || 'No team'))].sort());

  /** Visible skills, grouped by category for the header. */
  visibleSkills = computed(() => (this.data()?.skills ?? [])
    .filter(s => (this.showInactive() || s.active) && (!this.category() || (s.category || 'Uncategorised') === this.category())));
  groups = computed(() => {
    const m = new Map<string, Skill[]>();
    for (const s of this.visibleSkills()) m.set(s.category || 'Uncategorised', [...(m.get(s.category || 'Uncategorised') ?? []), s]);
    return [...m].map(([category, skills]) => ({ category, skills }));
  });
  people = computed(() => {
    const q = this.q().trim().toLowerCase(), min = this.minLevel(), skills = this.visibleSkills();
    return (this.data()?.people ?? []).filter(p => (!this.team() || (p.team || p.department || 'No team') === this.team())
      && (!q || p.name.toLowerCase().includes(q))
      && (!min || skills.some(s => (this.rating(p.id, s.id)?.level ?? 0) >= min)));
  });

  kpis = computed(() => {
    const d = this.data();
    if (!d) return null;
    const active = d.skills.filter(s => s.active);
    const ratedPeople = new Set(d.ratings.map(r => r.userId));
    const cov = this.coverage();
    return {
      skills: active.length, categories: new Set(active.map(s => s.category || 'Uncategorised')).size,
      ratedPeople: ratedPeople.size, people: d.people.length, ratings: d.ratings.length,
      gaps: cov.filter(c => c.status === 'Gap').length, spof: cov.filter(c => c.status === 'Single point').length,
      covered: cov.filter(c => c.status === 'Covered').length, withDemand: cov.filter(c => c.status !== 'No demand').length,
      unratedEvidence: this.unratedEvidence().length
    };
  });

  coverage = computed(() => {
    const d = this.data();
    if (!d) return [];
    const order: Record<Coverage, number> = { 'Gap': 0, 'Single point': 1, 'Thin': 2, 'Covered': 3, 'No demand': 4 };
    return d.skills.filter(s => s.active).map(s => {
      const dem = this.demandMap().get(s.id);
      const rated = d.ratings.filter(r => r.skillId === s.id);
      const proficient = rated.filter(r => r.level >= 3), experts = rated.filter(r => r.level >= 4);
      const name = (id: string) => d.people.find(p => p.id === id)?.name ?? 'Unknown';
      const hasDemand = !!dem && dem.openItems > 0;
      const status: Coverage = !hasDemand ? 'No demand' : proficient.length === 0 ? 'Gap' : proficient.length === 1 ? 'Single point' : proficient.length === 2 ? 'Thin' : 'Covered';
      return { skill: s, demand: dem, status, proficient: proficient.map(r => ({ name: name(r.userId), level: r.level })).sort((a, b) => b.level - a.level),
        experts: experts.length, developing: rated.filter(r => r.level <= 2).map(r => name(r.userId)) };
    }).sort((a, b) => order[a.status] - order[b.status] || (b.demand?.remainingHours ?? 0) - (a.demand?.remainingHours ?? 0));
  });

  /** People with real logged experience on a skill's projects but no rating for it. */
  unratedEvidence = computed(() => {
    const d = this.data();
    if (!d) return [];
    const people = new Map(d.people.map(p => [p.id, p])), skills = new Map(d.skills.map(s => [s.id, s]));
    return d.evidence.filter(e => e.hours >= EVIDENCE_HOURS && !this.ratingMap().has(e.userId + '|' + e.skillId) && people.has(e.userId) && skills.get(e.skillId)?.active)
      .map(e => ({ ...e, person: people.get(e.userId)!.name, skill: skills.get(e.skillId)!.name })).sort((a, b) => b.hours - a.hours);
  });

  editorView = computed(() => {
    const c = this.cell(), d = this.data();
    if (!c || !d) return null;
    const person = d.people.find(p => p.id === c.userId), skill = d.skills.find(s => s.id === c.skillId);
    if (!person || !skill) return null;
    return { person, skill, rating: this.rating(c.userId, c.skillId), evidence: this.evidence(c.userId, c.skillId), demand: this.demandMap().get(c.skillId) };
  });

  async ngOnInit() {
    const p = this.route.snapshot.queryParamMap;
    const t = p.get('tab') as Tab | null;
    if (t && this.tabs.some(x => x.key === t)) this.tab.set(t);
    this.category.set(p.get('category') ?? '');
    this.team.set(p.get('team') ?? '');
    this.q.set(p.get('q') ?? '');
    const min = Number(p.get('min'));
    if (min >= 1 && min <= 5) this.minLevel.set(min);
    await this.load();
  }

  async load() {
    try {
      this.data.set(await this.skills.matrix());
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(errorMessage(err, 'Could not load the skills matrix.'));
    } finally {
      this.loading.set(false);
    }
  }

  rating(userId: string, skillId: string) { return this.ratingMap().get(userId + '|' + skillId) ?? null; }
  evidence(userId: string, skillId: string) { return this.evidenceMap().get(userId + '|' + skillId) ?? null; }
  demandOf(skillId: string) { return this.demandMap().get(skillId) ?? null; }
  teamOf(p: SkillPerson) { return p.team || p.department || 'No team'; }
  levelLabel(l: number) { return LEVELS.find(x => x.level === l)?.label ?? ''; }

  setTab(t: Tab) { this.tab.set(t); this.sync(); }
  setFilter(key: 'category' | 'team' | 'q', v: string) { ({ category: this.category, team: this.team, q: this.q })[key].set(v); this.sync(); }
  setMin(v: number) { this.minLevel.set(+v); this.sync(); }

  private sync() {
    this.router.navigate([], { relativeTo: this.route, replaceUrl: true, queryParams: {
      tab: this.tab() === 'matrix' ? null : this.tab(), category: this.category() || null, team: this.team() || null,
      q: this.q() || null, min: this.minLevel() || null
    } });
  }

  // ---------- rating ----------

  openCell(userId: string, skillId: string) {
    if (!this.auth.can('Skills Matrix', 'edit')) return;   // rating = editing the matrix
    this.cell.set({ userId, skillId });
    this.editNote.set(this.rating(userId, skillId)?.note ?? '');
    this.error.set(null);
  }

  async setLevel(level: number) {
    const c = this.cell();
    if (!c) return;
    await this.run('rate', () => this.skills.rate(c.userId, c.skillId, level, this.editNote().trim() || null));
  }

  // ---------- catalog ----------

  async addSkill() {
    const name = this.newName().trim();
    if (!name) { this.error.set('Give the skill a name.'); return; }
    const ok = await this.run('add', () => this.skills.create({ name, category: this.newCategory().trim() || null, description: this.newDescription().trim() || null }));
    if (ok) { this.newName.set(''); this.newDescription.set(''); this.notice.set(`Added ${name}.`); }
  }

  startEdit(s: Skill) {
    this.editingId.set(s.id);
    this.editName.set(s.name);
    this.editCategory.set(s.category ?? '');
    this.editDescription.set(s.description ?? '');
    this.error.set(null);
  }

  async saveEdit(s: Skill) {
    const ok = await this.run('edit:' + s.id, () => this.skills.update(s.id, {
      name: this.editName().trim(), category: this.editCategory().trim() || null, description: this.editDescription().trim() || null }));
    if (ok) this.editingId.set(null);
  }

  async toggleActive(s: Skill) {
    await this.run('active:' + s.id, () => this.skills.update(s.id, { active: !s.active }));
  }

  async remove(s: Skill) {
    if (this.confirmDelete() !== s.id) { this.confirmDelete.set(s.id); return; }
    const ok = await this.run('del:' + s.id, () => this.skills.delete(s.id));
    if (ok) { this.confirmDelete.set(null); this.notice.set(`Deleted ${s.name} and its ${s.rated} ${s.rated === 1 ? 'rating' : 'ratings'}.`); }
  }

  async importTags() {
    this.notice.set(null);
    let created: Skill[] = [];
    const ok = await this.run('import', async () => { created = await this.skills.importProjectTags(); });
    if (ok) this.notice.set(created.length ? `Added ${created.length} from project tech tags: ${created.map(s => s.name).join(', ')}.` : 'Every project tech tag is already in the catalog.');
  }

  private async run(what: string, action: () => Promise<unknown>) {
    this.busy.set(what);
    this.error.set(null);
    try {
      await action();
      await this.load();
      return true;
    } catch (err) {
      this.error.set(errorMessage(err));
      return false;
    } finally {
      this.busy.set(null);
    }
  }

  statusClass(s: Coverage) {
    return s === 'Gap' ? 'bg-red-50 text-red-700 border-red-200' : s === 'Single point' ? 'bg-orange-50 text-orange-700 border-orange-200'
      : s === 'Thin' ? 'bg-amber-50 text-amber-700 border-amber-200' : s === 'Covered' ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : 'bg-slate-50 text-slate-500 border-slate-200';
  }

  initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]!.toUpperCase()).join(''); }
  fmtH(h: number) { return fmtHours(h); }
}
