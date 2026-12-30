import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { errorMessage } from '../../my-work/my-work-format';
import { environment } from '../../../environments/environment';

const API = `${environment.apiUrl}/ai/providers`;

interface Provider {
  id: string; name: string; providerType: string; model: string; apiKeyHint: string; baseUrl: string | null;
  enabled: boolean; isDefault: boolean; active: boolean; environment: boolean;
  testStatus: 'Untested' | 'Connected' | 'Failing' | null; testMessage: string | null; testedAt: string | null;
  requestCount: number; inputTokens: number; outputTokens: number; lastUsedAt: string | null;
  lastError: string | null; lastErrorAt: string | null; createdByName: string | null; createdAt: string | null;
}
interface Overview {
  providers: Provider[]; activeId: string | null; activeName: string | null; activeModel: string | null;
  suggestedModels: string[]; features: { name: string; path: string; description: string }[];
}
interface Form { name: string; model: string; customModel: string; apiKey: string; baseUrl: string; enabled: boolean; }

const MODEL_LABELS: Record<string, string> = {
  'claude-opus-5-5': 'Claude Opus 5.5 (recommended)',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5 (faster, lower cost)',
  'claude-haiku-5-5': 'Claude Haiku 5.5 (fastest, lowest cost)',
  'claude-fable-5-2': 'Claude Fable 5.2 (most capable, highest cost)'
};

/**
 * AI provider connections (Anthropic / Claude). Keys are write-only: the server stores them encrypted and only
 * ever returns the last four characters. The enabled default provider powers AI features; "Test" checks the key and
 * model with a Models API lookup, which uses no tokens.
 */
@Component({
  selector: 'app-admin-ai-providers',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  template: `
  <div class="px-6 py-4 text-slate-800">
    <div class="flex justify-between items-start mb-5 gap-4">
      <div>
        <h1 class="text-2xl font-bold m-0">AI Providers</h1>
        <p class="text-slate-500 m-0 text-sm">Claude connections used by the app's AI features. Keys are encrypted at rest and never shown again after saving.</p>
      </div>
      <button (click)="openNew()" class="px-3 py-2 rounded-md bg-indigo-600 text-white text-[12px] font-bold hover:bg-indigo-700"><i class="pi pi-plus text-[11px]"></i> Add provider</button>
    </div>

    @if (loading()) {
      <div class="py-16 text-center text-slate-400 text-sm"><i class="pi pi-spin pi-spinner text-2xl"></i></div>
    } @else if (loadError()) {
      <div class="py-12 text-center text-sm text-red-600">{{ loadError() }} <button (click)="load()" class="ml-2 font-bold text-indigo-600 hover:underline">Retry</button></div>
    } @else if (data(); as d) {

    <div class="rounded-xl border p-4 mb-5 flex items-center gap-4" [class]="d.activeId ? 'bg-emerald-50/50 border-emerald-200' : 'bg-amber-50/60 border-amber-200'">
      <i class="pi text-xl" [class]="d.activeId ? 'pi-check-circle text-emerald-600' : 'pi-exclamation-triangle text-amber-600'"></i>
      <div class="flex-1 text-[13px]">
        @if (d.activeId) {
          <div><strong>AI features use {{ d.activeName }}</strong> · <span class="font-mono text-[12px]">{{ d.activeModel }}</span></div>
          <div class="text-[12px] text-slate-500">The enabled default provider is used; without one, the backend's ANTHROPIC_API_KEY is the fallback.</div>
        } @else {
          <div><strong>No AI provider is active.</strong> AI features are unavailable until you add one (or enable and make one the default).</div>
        }
      </div>
      <div class="text-[11px] text-slate-500 text-right">
        @for (f of d.features; track f.path) { <div>Used by <a [routerLink]="f.path" class="font-bold text-indigo-600 hover:underline">{{ f.name }}</a></div> }
      </div>
    </div>

    @if (formOpen()) {
      <div class="bg-white border border-indigo-200 rounded-xl p-4 mb-5 shadow-sm">
        <div class="text-[14px] font-extrabold mb-3">{{ editing() ? 'Edit ' + editing()!.name : 'Add a Claude provider' }}</div>
        <div class="grid grid-cols-2 gap-3 text-[12px]">
          <label class="flex flex-col gap-1 font-bold text-slate-600">Name
            <input [ngModel]="form().name" (ngModelChange)="patch({ name: $event })" maxlength="80" placeholder="e.g. Anthropic production" class="px-2 py-1.5 border border-slate-200 rounded-md font-normal"></label>
          <label class="flex flex-col gap-1 font-bold text-slate-600">Model
            <select [ngModel]="form().model" (ngModelChange)="patch({ model: $event })" class="px-2 py-1.5 border border-slate-200 rounded-md bg-white font-normal">
              @for (m of d.suggestedModels; track m) { <option [value]="m">{{ label(m) }}</option> }
              <option value="__custom">Other model ID…</option>
            </select></label>
          @if (form().model === '__custom') {
            <label class="col-span-2 flex flex-col gap-1 font-bold text-slate-600">Model ID
              <input [ngModel]="form().customModel" (ngModelChange)="patch({ customModel: $event })" maxlength="80" placeholder="claude-…" class="px-2 py-1.5 border border-slate-200 rounded-md font-mono font-normal"></label>
          }
          <label class="col-span-2 flex flex-col gap-1 font-bold text-slate-600">API key
            <input type="password" autocomplete="new-password" [ngModel]="form().apiKey" (ngModelChange)="patch({ apiKey: $event })" maxlength="500"
                   [placeholder]="editing() ? 'Leave blank to keep the current key (' + editing()!.apiKeyHint + ')' : 'sk-ant-…'" class="px-2 py-1.5 border border-slate-200 rounded-md font-mono font-normal">
            <span class="font-normal text-slate-400">Create one in the Claude Console. It's encrypted before it's stored and is never sent back to the browser.</span></label>
          <label class="col-span-2 flex flex-col gap-1 font-bold text-slate-600">Base URL <span class="font-normal text-slate-400">(optional: only for a proxy or gateway in front of the Anthropic API)</span>
            <input [ngModel]="form().baseUrl" (ngModelChange)="patch({ baseUrl: $event })" maxlength="300" placeholder="https://api.anthropic.com" class="px-2 py-1.5 border border-slate-200 rounded-md font-normal"></label>
          <label class="flex items-center gap-2 font-bold text-slate-600"><input type="checkbox" [ngModel]="form().enabled" (ngModelChange)="patch({ enabled: $event })"> Enabled</label>
        </div>
        @if (error()) { <p class="text-[12px] text-red-600 font-bold mt-2 mb-0">{{ error() }}</p> }
        <div class="flex justify-end gap-2 mt-3 text-[12px]">
          <button (click)="formOpen.set(false)" class="px-3 py-1.5 rounded-md border border-slate-200 font-bold text-slate-600">Cancel</button>
          <button (click)="save()" [disabled]="busy() === 'save'" class="px-3 py-1.5 rounded-md bg-indigo-600 text-white font-bold disabled:opacity-50">{{ editing() ? 'Save' : 'Add provider' }}</button>
        </div>
      </div>
    } @else if (error()) { <p class="text-[12px] text-red-600 font-bold mb-3">{{ error() }}</p> }

    <div class="flex flex-col gap-3">
      @for (p of d.providers; track p.id) {
        <div class="bg-white border rounded-xl shadow-sm p-4" [class]="p.active ? 'border-emerald-300' : 'border-slate-200'" [class.opacity-70]="!p.enabled">
          <div class="flex items-start gap-4 flex-wrap">
            <div class="w-10 h-10 rounded-lg bg-orange-50 border border-orange-200 flex items-center justify-center text-orange-700 font-extrabold shrink-0">A</div>
            <div class="flex-1 min-w-[260px]">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-[15px] font-extrabold">{{ p.name }}</span>
                @if (p.active) { <span class="px-1.5 py-0.5 rounded border text-[10px] font-bold bg-emerald-50 text-emerald-700 border-emerald-200">In use</span> }
                @if (p.isDefault) { <span class="px-1.5 py-0.5 rounded border text-[10px] font-bold bg-amber-50 text-amber-800 border-amber-200"><i class="pi pi-star-fill text-[8px]"></i> Default</span> }
                @if (!p.enabled) { <span class="px-1.5 py-0.5 rounded border text-[10px] font-bold bg-slate-50 text-slate-500 border-slate-200">Disabled</span> }
                @if (p.environment) { <span class="px-1.5 py-0.5 rounded border text-[10px] font-bold bg-slate-50 text-slate-600 border-slate-200">From backend config</span> }
              </div>
              <div class="text-[12px] text-slate-500 mt-0.5">Anthropic · <span class="font-mono text-slate-700">{{ p.model }}</span> · key <span class="font-mono">{{ p.apiKeyHint }}</span>{{ p.baseUrl ? ' · via ' + p.baseUrl : '' }}</div>
              <div class="text-[12px] mt-1 flex items-center gap-1.5">
                <span class="inline-block w-2 h-2 rounded-full" [class]="p.testStatus === 'Connected' ? 'bg-emerald-500' : p.testStatus === 'Failing' ? 'bg-red-500' : 'bg-slate-300'"></span>
                <span class="font-bold">{{ p.testStatus || 'Untested' }}</span>
                @if (p.testMessage) { <span class="text-slate-500">· {{ p.testMessage }}</span> }
                @if (p.testedAt) { <span class="text-slate-400">· {{ ago(p.testedAt) }}</span> }
              </div>
              @if (p.lastError && p.lastErrorAt) { <div class="text-[11px] text-red-600 mt-0.5">Last error {{ ago(p.lastErrorAt) }}: {{ p.lastError }}</div> }
            </div>
            @if (!p.environment) {
              <div class="text-[11px] text-slate-500 text-right w-44">
                <div><strong class="text-slate-800 text-[13px]">{{ p.requestCount }}</strong> requests</div>
                <div>{{ tokens(p.inputTokens) }} in · {{ tokens(p.outputTokens) }} out</div>
                <div>{{ p.lastUsedAt ? 'Last used ' + ago(p.lastUsedAt) : 'Not used yet' }}</div>
              </div>
            }
            <div class="flex items-center gap-3 text-[11px] font-bold">
              <button (click)="test(p)" [disabled]="busy() === 'test:' + p.id" class="px-2.5 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                <i class="pi text-[10px]" [class]="busy() === 'test:' + p.id ? 'pi-spin pi-spinner' : 'pi-bolt'"></i> Test</button>
              @if (!p.environment) {
                @if (!p.isDefault) { <button (click)="makeDefault(p)" [disabled]="!p.enabled || !!busy()" class="text-indigo-600 hover:underline disabled:text-slate-300" [title]="p.enabled ? '' : 'Enable it first'">Make default</button> }
                <button (click)="toggle(p)" [disabled]="!!busy()" class="text-slate-600 hover:underline">{{ p.enabled ? 'Disable' : 'Enable' }}</button>
                <button (click)="edit(p)" class="text-indigo-600 hover:underline">Edit</button>
                <button (click)="remove(p)" [disabled]="!!busy()" [class]="confirmDelete() === p.id ? 'px-2 py-1 rounded-md bg-red-600 text-white' : 'text-red-600 hover:underline'">{{ confirmDelete() === p.id ? 'Confirm delete' : 'Delete' }}</button>
              }
            </div>
          </div>
        </div>
      } @empty {
        <div class="bg-white border border-dashed border-slate-300 rounded-xl py-14 text-center">
          <i class="pi pi-sparkles text-3xl text-slate-300"></i>
          <p class="text-[14px] font-bold text-slate-600 mt-2 mb-1">No AI providers yet</p>
          <p class="text-[12px] text-slate-400 m-0">Add a Claude API key to turn on AI features such as Requirements AI Capture.</p>
          <button (click)="openNew()" class="mt-4 px-3 py-2 rounded-md bg-indigo-600 text-white text-[12px] font-bold"><i class="pi pi-plus text-[11px]"></i> Add provider</button>
        </div>
      }
    </div>

    <p class="text-[11px] text-slate-400 mt-4 mb-0"><i class="pi pi-lock text-[10px] mr-1"></i>Keys are encrypted with AES-256-GCM using the backend's secrets key (swos.secrets.key, or ~/.swos/secret.key on the server), so the database alone can't reveal them. Only Anthropic (Claude) is supported: it's what the app's AI features call.</p>
    }
  </div>
  `
})
export class AiProvidersComponent implements OnInit {
  private http = inject(HttpClient);

  data = signal<Overview | null>(null);
  loading = signal(true);
  loadError = signal<string | null>(null);
  error = signal<string | null>(null);
  busy = signal<string | null>(null);
  formOpen = signal(false);
  editingId = signal<string | null>(null);
  form = signal<Form>(this.blank());
  confirmDelete = signal<string | null>(null);

  editing = computed(() => this.data()?.providers.find(p => p.id === this.editingId()) ?? null);

  async ngOnInit() { await this.load(); }

  async load() {
    try {
      this.data.set(await firstValueFrom(this.http.get<Overview>(API)));
      this.loadError.set(null);
    } catch (err) {
      this.loadError.set(errorMessage(err, 'Could not load AI providers.'));
    } finally {
      this.loading.set(false);
    }
  }

  private blank(): Form { return { name: '', model: 'claude-opus-5-5', customModel: '', apiKey: '', baseUrl: '', enabled: true }; }
  patch(p: Partial<Form>) { this.form.update(f => ({ ...f, ...p })); }
  label(m: string) { return MODEL_LABELS[m] ?? m; }

  openNew() {
    this.editingId.set(null);
    this.form.set({ ...this.blank(), name: this.data()?.providers.some(p => !p.environment) ? '' : 'Anthropic' });
    this.error.set(null);
    this.formOpen.set(true);
  }
  edit(p: Provider) {
    const known = this.data()?.suggestedModels.includes(p.model);
    this.editingId.set(p.id);
    this.form.set({ name: p.name, model: known ? p.model : '__custom', customModel: known ? '' : p.model, apiKey: '', baseUrl: p.baseUrl ?? '', enabled: p.enabled });
    this.error.set(null);
    this.formOpen.set(true);
  }

  async save() {
    const f = this.form(), model = f.model === '__custom' ? f.customModel.trim() : f.model;
    if (!f.name.trim()) { this.error.set('Give the provider a name.'); return; }
    if (!model) { this.error.set('Enter the model ID.'); return; }
    if (!this.editingId() && !f.apiKey.trim()) { this.error.set('Paste the API key.'); return; }
    const body: Record<string, unknown> = { name: f.name.trim(), model, baseUrl: f.baseUrl.trim() || null, enabled: f.enabled };
    if (f.apiKey.trim()) body['apiKey'] = f.apiKey.trim();
    const id = this.editingId();
    const ok = await this.run('save', async () => {
      const saved = id ? await firstValueFrom(this.http.put<Provider>(`${API}/${id}`, body))
                       : await firstValueFrom(this.http.post<Provider>(API, body));
      // Check the new connection straight away (no tokens used).
      await firstValueFrom(this.http.post<Provider>(`${API}/${saved.id}/test`, {}));
    });
    if (ok) { this.formOpen.set(false); this.form.update(x => ({ ...x, apiKey: '' })); }
  }

  test(p: Provider) { return this.run('test:' + p.id, () => firstValueFrom(this.http.post(`${API}/${p.id}/test`, {}))); }
  makeDefault(p: Provider) { return this.run('default:' + p.id, () => firstValueFrom(this.http.post(`${API}/${p.id}/default`, {}))); }
  toggle(p: Provider) { return this.run('toggle:' + p.id, () => firstValueFrom(this.http.put(`${API}/${p.id}`, { enabled: !p.enabled }))); }
  async remove(p: Provider) {
    if (this.confirmDelete() !== p.id) { this.confirmDelete.set(p.id); return; }
    if (await this.run('del:' + p.id, () => firstValueFrom(this.http.delete(`${API}/${p.id}`)))) this.confirmDelete.set(null);
  }

  private async run(what: string, action: () => Promise<unknown>) {
    this.busy.set(what);
    this.error.set(null);
    try { await action(); await this.load(); return true; }
    catch (err) { this.error.set(errorMessage(err)); await this.load(); return false; }
    finally { this.busy.set(null); }
  }

  tokens(n: number) { return n >= 1_000_000 ? (n / 1_000_000).toFixed(1) + 'M' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n); }
  ago(ts: string) {
    const mins = Math.round((Date.now() - new Date(ts).getTime()) / 60000);
    return mins < 1 ? 'just now' : mins < 60 ? `${mins}m ago` : mins < 1440 ? `${Math.round(mins / 60)}h ago` : `${Math.round(mins / 1440)}d ago`;
  }
}
