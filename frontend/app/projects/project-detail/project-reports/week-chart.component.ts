import { Component, computed, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';

export interface ChartSeries {
  name: string;
  values: (number | null)[];
  /** Mark colour (identity only; text stays in ink tokens). */
  color: string;
  kind: 'line' | 'bar';
  /** Dashed line, e.g. a forecast. */
  dashed?: boolean;
}

/**
 * Small single-axis chart over weekly buckets: thin 2px lines and/or rounded bars, recessive grid, an optional
 * labelled reference line, a crosshair + tooltip listing every series at the hovered week, a legend for 2+ series,
 * and a table view so no value depends on hovering or colour.
 */
@Component({
  selector: 'app-week-chart',
  standalone: true,
  imports: [CommonModule],
  template: `
  <div class="relative">
    <div class="flex items-center gap-3 mb-1 text-[11px] text-slate-600 min-h-[18px]">
      @if (series().length > 1) {
        @for (s of series(); track s.name) {
          <span class="flex items-center gap-1">
            @if (s.kind === 'bar') { <span class="inline-block w-2.5 h-2.5 rounded-sm" [style.background]="s.color"></span> }
            @else { <svg width="14" height="6"><line x1="0" y1="3" x2="14" y2="3" [attr.stroke]="s.color" stroke-width="2" [attr.stroke-dasharray]="s.dashed ? '3 2' : null"></line></svg> }
            {{ s.name }}</span>
        }
      }
      <button (click)="table.set(!table())" class="ml-auto text-[10px] font-bold text-slate-400 hover:text-indigo-600">{{ table() ? 'Chart' : 'Table' }}</button>
    </div>

    @if (table()) {
      <div class="max-h-[220px] overflow-y-auto border border-slate-100 rounded">
        <table class="w-full text-[11px]">
          <thead class="sticky top-0 bg-slate-50"><tr><th class="text-left px-2 py-1 text-slate-500">Week of</th>@for (s of series(); track s.name) { <th class="text-right px-2 py-1 text-slate-500">{{ s.name }}</th> }</tr></thead>
          <tbody>@for (l of labels(); track $index; let i = $index) {
            <tr class="border-t border-slate-50"><td class="px-2 py-0.5">{{ l }}</td>@for (s of series(); track s.name) { <td class="px-2 py-0.5 text-right font-bold">{{ s.values[i] == null ? '—' : fmt(s.values[i]!) }}</td> }</tr>
          }</tbody>
        </table>
      </div>
    } @else {
      <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" class="w-full block" [style.height.px]="H" (pointermove)="move($event)" (pointerleave)="hover.set(null)">
        @for (t of ticks(); track t) {
          <line [attr.x1]="PL" [attr.x2]="W - PR" [attr.y1]="y(t)" [attr.y2]="y(t)" stroke="#e2e8f0" stroke-width="1"></line>
          <text [attr.x]="PL - 4" [attr.y]="y(t) + 3" text-anchor="end" font-size="9" fill="#94a3b8">{{ fmt(t) }}</text>
        }
        @for (l of labels(); track $index; let i = $index) {
          @if (showLabel(i)) { <text [attr.x]="x(i)" [attr.y]="H - 4" text-anchor="middle" font-size="9" fill="#94a3b8">{{ l }}</text> }
        }
        @if (reference(); as r) {
          <line [attr.x1]="PL" [attr.x2]="W - PR" [attr.y1]="y(r.value)" [attr.y2]="y(r.value)" stroke="#475569" stroke-width="1" stroke-dasharray="4 3"></line>
          <text [attr.x]="PL + 4" [attr.y]="y(r.value) - 4" text-anchor="start" font-size="9" fill="#475569">{{ r.label }}</text>
        }
        @for (s of bars(); track s.name; let si = $index) {
          @for (v of s.values; track $index; let i = $index) {
            @if (v) {
              <path [attr.d]="barPath(i, v, si)" [attr.fill]="s.color" [attr.opacity]="hover() === null || hover() === i ? 1 : 0.55"></path>
            }
          }
        }
        @for (s of lines(); track s.name) {
          <path [attr.d]="linePath(s.values)" fill="none" [attr.stroke]="s.color" stroke-width="2" stroke-linejoin="round" [attr.stroke-dasharray]="s.dashed ? '5 4' : null"></path>
        }
        @if (hover() !== null) {
          <line [attr.x1]="x(hover()!)" [attr.x2]="x(hover()!)" [attr.y1]="PT" [attr.y2]="H - PB" stroke="#94a3b8" stroke-width="1"></line>
          @for (s of lines(); track s.name) {
            @if (s.values[hover()!] != null) { <circle [attr.cx]="x(hover()!)" [attr.cy]="y(s.values[hover()!]!)" r="4" [attr.fill]="s.color" stroke="#fff" stroke-width="2"></circle> }
          }
        }
      </svg>
      @if (hover() !== null) {
        <div class="absolute z-10 pointer-events-none bg-white border border-slate-200 rounded-md shadow-md px-2.5 py-1.5 text-[11px]"
             [style.left.%]="tipLeft()" [style.top.px]="24" [style.transform]="tipLeft() > 60 ? 'translateX(-105%)' : 'translateX(8px)'">
          <div class="text-slate-500 mb-0.5">Week of {{ labels()[hover()!] }}</div>
          @for (s of series(); track s.name) {
            <div class="flex items-center gap-1.5 whitespace-nowrap">
              <svg width="10" height="4"><line x1="0" y1="2" x2="10" y2="2" [attr.stroke]="s.color" stroke-width="2"></line></svg>
              <strong class="text-slate-800">{{ s.values[hover()!] == null ? '—' : fmt(s.values[hover()!]!) }}</strong><span class="text-slate-500">{{ s.name }}</span>
            </div>
          }
        </div>
      }
    }
  </div>
  `
})
export class WeekChartComponent {
  labels = input.required<string[]>();
  series = input.required<ChartSeries[]>();
  reference = input<{ value: number; label: string } | null>(null);
  unit = input('');
  H = 190;
  readonly W = 560; readonly PL = 40; readonly PR = 10; readonly PT = 10; readonly PB = 18;

  table = signal(false);
  hover = signal<number | null>(null);

  bars = computed(() => this.series().filter(s => s.kind === 'bar'));
  lines = computed(() => this.series().filter(s => s.kind === 'line'));
  private max = computed(() => {
    const vals = this.series().flatMap(s => s.values.filter((v): v is number => v != null));
    const r = this.reference()?.value ?? 0;
    return niceMax(Math.max(1, r, ...vals));
  });
  ticks = computed(() => {
    const m = this.max();
    const ints = this.series().every(s => s.values.every(v => v == null || Number.isInteger(v)));
    if (ints && m <= 5) return Array.from({ length: m + 1 }, (_, i) => i);   // small counts: whole-number ticks
    return [0, m / 4, m / 2, (3 * m) / 4, m];
  });
  private step = computed(() => (this.W - this.PL - this.PR) / Math.max(1, this.labels().length));

  x(i: number) { return this.PL + this.step() * (i + 0.5); }
  y(v: number) { return this.PT + (1 - v / this.max()) * (this.H - this.PT - this.PB); }
  showLabel(i: number) { const n = this.labels().length, every = Math.ceil(n / 8); return i % every === 0 || i === n - 1; }
  tipLeft() { return this.hover() === null ? 0 : this.x(this.hover()!) / this.W * 100; }

  /** Bar with a 4px rounded top anchored to the baseline; 2px gap between adjacent bars. */
  barPath(i: number, v: number, si: number) {
    const n = this.bars().length, slot = this.step() - 2, w = Math.max(2, Math.min(28, slot / n - (n > 1 ? 2 : 0)));
    const x0 = this.x(i) - (w * n + (n - 1) * 2) / 2 + si * (w + 2), y0 = this.y(v), base = this.y(0);
    const r = Math.min(4, w / 2, base - y0);
    return `M ${x0} ${base} V ${y0 + r} Q ${x0} ${y0} ${x0 + r} ${y0} H ${x0 + w - r} Q ${x0 + w} ${y0} ${x0 + w} ${y0 + r} V ${base} Z`;
  }
  linePath(values: (number | null)[]) {
    let d = '', pen = false;
    values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'} ${this.x(i)} ${this.y(v)} `;
      pen = true;
    });
    return d;
  }
  move(e: PointerEvent) {
    const svg = e.currentTarget as SVGSVGElement, rect = svg.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width * this.W;
    const i = Math.floor((px - this.PL) / this.step());
    this.hover.set(i >= 0 && i < this.labels().length ? i : null);
  }
  fmt(v: number) {
    const u = this.unit();
    const n = Math.abs(v) >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : String(+v.toFixed(1));
    return u === '$' ? '$' + n : n + u;
  }
}

function niceMax(v: number) {
  if (v <= 5) return Math.ceil(v);
  const p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
