import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Sheet, readCaseFile } from '../requirements/case-import/case-file';
import { todayIso } from '../my-work/my-work-format';
import { CompanyService, ImportBody, Imported, Person, PersonRef, errorText, every } from './company.service';
import { PersonSelectComponent } from './person-select.component';
import { FileItem, FileJob, FileProject, guessArea, isJobSheet, isProjectSheet, isWeekSheet, matchPerson, matchProject, names, readJobs, readProjects, readWeek, weekOf } from './tracker-file';

/** Moves the Excel tracker into the app: projects, regular jobs and one week's items, checked by the user first. */
@Component({
  selector: 'app-tracker-import',
  standalone: true,
  imports: [DatePipe, RouterLink, PersonSelectComponent],
  styleUrl: './company.scss',
  styles: `
    .drop { display: block; border: 2px dashed #cbd5e1; border-radius: 12px; background: #fff; padding: 40px 16px; text-align: center; cursor: pointer; }
    .drop.over, .drop:hover { border-color: #6366f1; background: #eef2ff; }
    .drop input { position: absolute; opacity: 0; width: 1px; height: 1px; padding: 0; }
    .drop:focus-within { outline: 2px solid #6366f1; outline-offset: 2px; }
    .map { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 8px 20px; padding: 14px 16px; }
    .map label { display: grid; grid-template-columns: 1fr 1.3fr; gap: 8px; align-items: center; }
    .map select { width: 100%; }
    td:first-child, th:first-child { width: 36px; }
    .off td { opacity: .5; }`,
  template: `
  <div class="head"><h1>Import from Excel</h1>
    @if (fileName()) { <span class="sub">{{ fileName() }}</span><button type="button" class="btn push" (click)="reset()">Choose another file</button> }</div>
  @if (error()) { <p class="error" role="alert">{{ error() }}</p> }

  @if (result(); as r) {
    <div class="okmsg" role="status">Imported {{ r.projects }} {{ r.projects === 1 ? 'project' : 'projects' }}, {{ r.items }} plan {{ r.items === 1 ? 'item' : 'items' }} and {{ r.jobs }} regular {{ r.jobs === 1 ? 'job' : 'jobs' }}.
      @if (r.projectsUpdated) { {{ r.projectsUpdated }} {{ r.projectsUpdated === 1 ? 'project that was' : 'projects that were' }} already here got the tracker's details. }</div>
    @if (r.skipped.length) { <section class="card"><header><h2>Skipped, already here</h2></header><ul style="margin:0;padding:12px 32px">@for (s of r.skipped; track $index) { <li>{{ s }}</li> }</ul></section> }
    <div class="head"><a class="btn main" routerLink="/company/overview">Open the overview</a><a class="btn" routerLink="/company/plan">Weekly plan</a><a class="btn" routerLink="/company/projects">Projects</a><a class="btn" routerLink="/company/jobs">Regular jobs</a></div>
  } @else if (!fileName()) {
    <label class="drop" [class.over]="over()" (dragover)="$event.preventDefault(); over.set(true)" (dragleave)="over.set(false)" (drop)="$event.preventDefault(); over.set(false); read($event.dataTransfer?.files?.[0])">
      <input type="file" accept=".xlsx,.xlsm" (change)="read($any($event.target).files[0])">
      <strong>{{ reading() ? 'Reading…' : 'Drop the company tracker here, or click to choose' }}</strong>
      <div class="muted" style="margin-top:6px">Reads the sheets "All Projects", "Regular Activities" and "Week of …". You check everything before it's saved. Other sheets, including any with passwords, are ignored.</div>
    </label>
  } @else {
    @if (weeks().length) {
      <div class="head"><label>Weekly items from <select (change)="pickWeek(+$any($event.target).value)">
        @for (w of weeks(); track w.sheet.name; let i = $index) { <option [value]="i" [selected]="i === weekIndex()">{{ w.sheet.name.trim() }}</option> }
      </select></label>
      <span class="muted">Planned for the week of {{ week() | date:'d MMM y' }}. Unfinished items carry over to this week.</span></div>
    }

    @if (unknown().length) {
      <section class="card"><header><h2>Who are these people?</h2><span class="muted">Their names didn't match exactly one user. Anyone left without an account is kept as a name only.</span></header>
        <div class="map">@for (n of unknown(); track n) { <label>{{ n }} <app-person-select [people]="people()" [personId]="chosen()[n] ?? null" [label]="'User for ' + n" empty="No account" (picked)="choose(n, $event.id)" /></label> }</div></section>
    }
    @if (fileAreas().length) {
      <section class="card"><header><h2>Areas</h2><span class="muted">Where each part of the sheet goes in the weekly plan</span></header>
        <div class="map">@for (a of fileAreas(); track a) { <label>{{ a }} <select [attr.aria-label]="'Area for ' + a" (change)="setArea(a, $any($event.target).value)">
          @for (x of areas(); track x) { <option [value]="x" [selected]="areaFor(a) === x">{{ x }}</option> }
          @if (!areas().includes(a)) { <option [value]="a" [selected]="areaFor(a) === a">New area: {{ a }}</option> }
        </select></label> }</div></section>
    }

    <section class="card"><header><input type="checkbox" aria-label="All projects" [checked]="allOn('p', projects().length)" (change)="toggleAll('p', projects().length)"><h2>Projects</h2><span class="muted">{{ count('p', projects().length) }} of {{ projects().length }}</span></header>
      @if (projects().length) { <div class="scroll"><table><thead><tr><th></th><th>Project</th><th>Type</th><th>Region</th><th>Manager</th><th>Lead</th><th>Health</th><th>Next step</th></tr></thead><tbody>
        @for (p of projects(); track $index; let i = $index) { <tr [class.off]="off().has('p' + i)">
          <td><input type="checkbox" [attr.aria-label]="p.name" [checked]="!off().has('p' + i)" (change)="toggle('p' + i)"></td>
          <td class="title">{{ p.name }}@if (p.closed) { <span class="tag">Closed</span> }</td><td>{{ p.kind }}</td><td>{{ p.region }}</td><td>{{ show(p.manager) }}</td><td>{{ show(p.lead) }}</td>
          <td><span class="tag" [class]="p.health?.toLowerCase() ?? ''">{{ p.health || 'Not set' }}</span></td><td><div class="clamp pre">{{ p.nextStep }}</div></td></tr> }
      </tbody></table></div> } @else { <p class="empty">No "All Projects" sheet with projects in this file.</p> }</section>

    <section class="card"><header><input type="checkbox" aria-label="All weekly items" [checked]="allOn('i', items().length)" (change)="toggleAll('i', items().length)"><h2>Weekly items</h2><span class="muted">{{ count('i', items().length) }} of {{ items().length }}</span></header>
      @if (items().length) { <div class="scroll"><table><thead><tr><th></th><th>Item</th><th>Area</th><th>Project</th><th>Who</th><th>Due</th><th>Status</th></tr></thead><tbody>
        @for (x of items(); track $index; let i = $index) { <tr [class.off]="off().has('i' + i)">
          <td><input type="checkbox" [attr.aria-label]="x.title" [checked]="!off().has('i' + i)" (change)="toggle('i' + i)"></td>
          <td><span class="title">{{ x.title }}</span>@for (n of x.notes; track $index) { <div class="small muted">{{ n }}</div> }</td>
          <td>{{ areaFor(x.area) }}</td><td>{{ projectFor(x) }}</td><td>{{ x.people.length ? show(x.people.join(',')) : 'Nobody' }}</td><td class="nowrap">{{ x.dueDate ? (x.dueDate | date:'d MMM y') : '' }}</td><td class="nowrap">{{ x.status }}</td></tr> }
      </tbody></table></div> } @else { <p class="empty">No "Week of …" sheet with items in this file.</p> }</section>

    <section class="card"><header><input type="checkbox" aria-label="All regular jobs" [checked]="allOn('j', jobs().length)" (change)="toggleAll('j', jobs().length)"><h2>Regular jobs</h2><span class="muted">{{ count('j', jobs().length) }} of {{ jobs().length }}</span></header>
      @if (jobs().length) { <div class="scroll"><table><thead><tr><th></th><th>Job</th><th>How often</th><th>Owner</th><th>Backup</th><th>Last done</th></tr></thead><tbody>
        @for (j of jobs(); track $index; let i = $index) { <tr [class.off]="off().has('j' + i)">
          <td><input type="checkbox" [attr.aria-label]="j.title" [checked]="!off().has('j' + i)" (change)="toggle('j' + i)"></td>
          <td class="title">{{ j.title }}</td><td class="nowrap">{{ every(j) }}@if (j.guessed) { <span class="tag yellow">check</span> }</td><td>{{ show(j.owners[0] || '') || 'Nobody' }}</td><td>{{ show(j.backups[0] || '') }}</td>
          <td class="nowrap">{{ j.lastRunOn ? (j.lastRunOn | date:'d MMM y') : 'Not known' }}</td></tr> }
      </tbody></table></div> } @else { <p class="empty">No "Regular Activities" sheet with jobs in this file.</p> }</section>

    <div class="head"><button type="button" class="btn main" [disabled]="busy() || !total()" (click)="send()">{{ busy() ? 'Importing…' : 'Import ' + total() + (total() === 1 ? ' row' : ' rows') }}</button>
      <span class="muted">People given open items get one notification. Rows that are already here are skipped.</span></div>
  }`
})
export class TrackerImportComponent implements OnInit {
  private api = inject(CompanyService);
  readonly every = every;

  people = signal<Person[]>([]);
  areas = signal<string[]>([]);
  existing = signal<string[]>([]);
  error = signal<string | null>(null);
  fileName = signal('');
  over = signal(false);
  reading = signal(false);
  busy = signal(false);
  result = signal<Imported | null>(null);

  projects = signal<FileProject[]>([]);
  jobs = signal<FileJob[]>([]);
  weeks = signal<{ sheet: Sheet; week: string }[]>([]);
  weekIndex = signal(0);
  /** Unticked rows: "p3", "i0", "j7". */
  off = signal<ReadonlySet<string>>(new Set());
  /** Name in the file → user id, or null for "no account". */
  chosen = signal<Record<string, string | null>>({});
  private areaChoice = signal<Record<string, string>>({});

  week = computed(() => this.weeks()[this.weekIndex()]?.week ?? todayIso());
  items = computed<FileItem[]>(() => { const w = this.weeks()[this.weekIndex()]; return w ? readWeek(w.sheet, w.week) : []; });
  fileAreas = computed(() => [...new Set(this.items().map(i => i.area))]);
  unknown = computed(() => {
    const all = [...this.items().flatMap(i => i.people), ...this.jobs().flatMap(j => [j.owners[0], j.backups[0]]), ...this.projects().flatMap(p => [p.manager, p.lead, p.reviewer].flatMap(names))];
    return [...new Set(all.filter(Boolean))].filter(n => !matchPerson(n, this.people())).sort((a, b) => a.localeCompare(b));
  });
  total = computed(() => this.count('p', this.projects().length) + this.count('i', this.items().length) + this.count('j', this.jobs().length));

  private ready: Promise<void> = Promise.resolve();
  ngOnInit() { this.ready = this.load(); }

  private async load() {
    try {
      const [people, areas, open, closed] = await Promise.all([this.api.people(), this.api.areas(), this.api.projects(false), this.api.projects(true)]);
      this.people.set(people);
      this.areas.set(areas.map(a => a.name));
      this.existing.set([...open, ...closed].map(p => p.name));
    } catch (e) { this.error.set(errorText(e, 'Could not load the people, areas and projects.')); }
  }

  async read(file: File | undefined) {
    if (!file) return;
    this.reset();
    this.reading.set(true);
    try {
      await this.ready;
      if (!/\.xls[xm]$/i.test(file.name)) throw new Error('Choose the tracker as an Excel file (.xlsx).');
      const today = todayIso(), sheets = (await readCaseFile(file)).sheets;
      const p = sheets.find(isProjectSheet), j = sheets.find(isJobSheet);
      const weeks = sheets.filter(isWeekSheet).map(sheet => ({ sheet, week: weekOf(sheet.name, today) })).filter((w): w is { sheet: Sheet; week: string } => !!w.week).sort((a, b) => b.week.localeCompare(a.week));
      if (!p && !j && !weeks.length) throw new Error('This file has no "All Projects", "Regular Activities" or "Week of …" sheet.');
      this.projects.set(p ? readProjects(p, today) : []);
      this.jobs.set(j ? readJobs(j, today) : []);
      this.weeks.set(weeks);
      this.fileName.set(file.name);
    } catch (e) { this.error.set((e as Error).message || 'Could not read the file.'); } finally { this.reading.set(false); }
  }

  reset() {
    this.fileName.set(''); this.error.set(null); this.result.set(null);
    this.projects.set([]); this.jobs.set([]); this.weeks.set([]); this.weekIndex.set(0);
    this.off.set(new Set()); this.chosen.set({}); this.areaChoice.set({});
  }
  /** The ticks belong to the week shown before. */
  pickWeek(i: number) { this.weekIndex.set(i); this.off.update(s => new Set([...s].filter(k => k[0] !== 'i'))); }

  toggle(k: string) { this.off.update(s => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n; }); }
  count(kind: string, n: number) { const o = this.off(); let c = 0; for (let i = 0; i < n; i++) if (!o.has(kind + i)) c++; return c; }
  allOn(kind: string, n: number) { return n > 0 && this.count(kind, n) === n; }
  toggleAll(kind: string, n: number) {
    const on = this.allOn(kind, n);
    this.off.update(s => { const x = new Set([...s].filter(k => k[0] !== kind)); if (on) for (let i = 0; i < n; i++) x.add(kind + i); return x; });
  }

  choose(name: string, id: string | null) { this.chosen.update(c => ({ ...c, [name]: id })); }
  setArea(a: string, to: string) { this.areaChoice.update(c => ({ ...c, [a]: to })); }
  areaFor(a: string) { return this.areaChoice()[a] ?? guessArea(a, this.areas()) ?? a; }

  private find(name: string): Person | undefined { const id = this.chosen()[name]; return id ? this.people().find(p => p.id === id) : matchPerson(name, this.people()); }
  /** Names as they'll be saved. */
  show(text: string) { return names(text).map(n => this.find(n)?.name ?? n).join(', '); }
  /** Several names in one cell stay as text: a project has one manager, lead and reviewer. */
  private ref(text: string): PersonRef {
    const all = names(text), one = all.length === 1 ? this.find(all[0]) : undefined;
    return one ? { id: one.id, name: one.name } : { id: null, name: all.length ? this.show(text) : null };
  }
  projectFor(x: FileItem) {
    const chosen = this.projects().filter((_, i) => !this.off().has('p' + i)).map(p => p.name);
    return matchProject(x.category, [...new Set([...chosen, ...this.existing()])]);
  }

  async send() {
    const on = <T>(kind: string, list: T[]) => list.filter((_, i) => !this.off().has(kind + i));
    const body: ImportBody = {
      projects: on('p', this.projects()).map(p => {
        const m = this.ref(p.manager), l = this.ref(p.lead), r = this.ref(p.reviewer);
        return { name: p.name, description: p.description, endDate: p.endDate, tracking: { kind: p.kind, region: p.region?.slice(0, 60) ?? null, managerId: m.id, managerName: m.name, leadId: l.id, leadName: l.name,
          reviewerId: r.id, reviewerName: r.name, health: p.health, nextStep: p.nextStep?.slice(0, 5000) ?? null, closed: p.closed } };
      }),
      items: on('i', this.items()).map(x => {
        const found = x.people.map(n => this.find(n)), missing = x.people.filter((_, i) => !found[i]);
        return { title: x.title, area: this.areaFor(x.area), projectName: this.projectFor(x), people: [...new Set(found.filter((p): p is Person => !!p).map(p => p.id))], dueDate: x.dueDate, status: x.status,
          description: [...(this.areaFor(x.area) === x.area ? [] : [x.area]), ...x.notes, ...(missing.length ? ['People without an account: ' + missing.join(', ')] : [])].join('\n') || null, week: this.week() };
      }),
      jobs: on('j', this.jobs()).map(j => {
        const o = this.ref(j.owners[0] ?? ''), b = this.ref(j.backups[0] ?? '');
        return { area: null, job: { title: j.title, areaId: null, ownerId: o.id, ownerName: o.name, backupId: b.id, backupName: b.name, everyCount: j.everyCount, everyUnit: j.everyUnit, link: j.link, note: j.notes.join('\n') || null,
          active: true, startsOn: null, lastRunOn: j.lastRunOn, lastOk: j.ok } };
      })
    };
    this.busy.set(true);
    this.error.set(null);
    try { this.result.set(await this.api.importAll(body)); } catch (e) { this.error.set(errorText(e, 'Could not import. Nothing was saved.')); } finally { this.busy.set(false); }
  }
}
