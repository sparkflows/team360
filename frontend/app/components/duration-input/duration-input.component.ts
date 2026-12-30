import { Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild, signal } from '@angular/core';

/**
 * Time spent as two boxes, hours and minutes ("1 h 30 m", "0 h 5 m"), for logging and editing time entries.
 * Two-way bound in hours: [value]="hours()" (valueChange)="hours.set($event)". Emits null when both boxes are empty,
 * otherwise hours + minutes / 60 (4 decimals, minute precision). The server takes 1 minute to 24 hours per entry.
 */
@Component({
  selector: 'app-duration-input',
  standalone: true,
  template: `
    <span class="dur" [class.dark]="dark" [class.compact]="compact" role="group" [attr.aria-label]="label">
      <span class="box">
        <input #hoursBox type="number" inputmode="numeric" min="0" max="24" step="1" placeholder="0"
               [value]="h()" (input)="onHours($any($event.target).value)" [attr.aria-label]="label + ' hours'" data-part="hours">
        <span class="unit">h</span>
      </span>
      <span class="box">
        <input type="number" inputmode="numeric" min="0" max="59" step="1" placeholder="0"
               [value]="m()" (input)="onMinutes($any($event.target).value)" [attr.aria-label]="label + ' minutes'" data-part="minutes">
        <span class="unit">m</span>
      </span>
    </span>
  `,
  styles: [`
    :host { display: inline-flex; }
    .dur { display: inline-flex; gap: 6px; align-items: stretch; }
    .box { display: inline-flex; align-items: center; border: 1px solid #e2e8f0; border-radius: 6px; background: #fff; overflow: hidden; }
    .box:focus-within { border-color: #818cf8; box-shadow: 0 0 0 2px rgba(129, 140, 248, .25); }
    input { width: 3.25rem; border: 0; outline: 0; background: transparent; padding: 6px 2px 6px 8px; font: inherit; font-size: 13px; color: inherit; text-align: right; }
    input::placeholder { color: #cbd5e1; }
    .unit { padding: 0 8px 0 2px; font-size: 11px; font-weight: 700; color: #94a3b8; }
    .compact { gap: 4px; }
    .compact input { width: 2.4rem; padding: 4px 1px 4px 5px; font-size: 11px; }
    .compact .unit { padding: 0 5px 0 1px; font-size: 10px; }
    .dark .box { background: #1e293b; border-color: #334155; }
    .dark input { color: #f1f5f9; }
    .dark input::placeholder { color: #64748b; }
    .dark .unit { color: #94a3b8; }
  `]
})
export class DurationInputComponent implements OnChanges {
  /** Hours (e.g. 1.5 = 1 h 30 m), or null for empty. */
  @Input() value: number | null | undefined = null;
  @Output() valueChange = new EventEmitter<number | null>();
  @Input() label = 'Time';
  @Input() dark = false;
  @Input() compact = false;
  /** Focus the hours box when shown. */
  @Input() autofocus = false;
  @ViewChild('hoursBox') hoursBox?: ElementRef<HTMLInputElement>;

  h = signal<string>('');
  m = signal<string>('');
  /** Last value this component emitted, so echoes of it don't reformat what the user is typing. */
  private emitted: number | null | undefined = undefined;

  ngOnChanges(ch: SimpleChanges) {
    if (ch['value'] && this.value !== this.emitted) this.split(this.value);
  }

  ngAfterViewInit() {
    if (this.autofocus) setTimeout(() => this.hoursBox?.nativeElement.focus());
  }

  onHours(v: string) { this.h.set(v); this.emit(); }
  onMinutes(v: string) { this.m.set(v); this.emit(); }

  private split(v: number | null | undefined) {
    if (v == null || !(v > 0)) { this.h.set(''); this.m.set(''); return; }
    const total = Math.round(v * 60);
    this.h.set(String(Math.floor(total / 60)));
    this.m.set(String(total % 60));
  }

  private emit() {
    const hs = this.h().trim(), ms = this.m().trim();
    let out: number | null;
    if (hs === '' && ms === '') out = null;
    else {
      const hh = hs === '' ? 0 : Number(hs), mm = ms === '' ? 0 : Number(ms);
      // NaN (or negative) passes through so the form's own check can say what's wrong
      out = Number.isNaN(hh) || Number.isNaN(mm) ? NaN : Math.round((hh + mm / 60) * 10000) / 10000;
    }
    this.emitted = out;
    this.valueChange.emit(out);
  }
}

/** Shared check for a duration in hours: null when fine, else the message to show. */
export function durationProblem(h: number | null | undefined): string | null {
  if (h == null) return 'Enter the time (hours and/or minutes).';
  if (Number.isNaN(h) || h < 0) return 'Enter whole hours and minutes.';
  if (h < 1 / 60 - 1e-9) return 'Time must be at least 1 minute.';
  if (h > 24) return 'Time can be at most 24 hours.';
  return null;
}

/**
 * Reads a typed duration as hours: "1:30", "0:05", "1h 30m", "1h", "45m", "90min", "1.5" (plain numbers are hours).
 * Empty → 0. Returns null when it can't be read. Rounded to 4 decimals (minute precision).
 */
export function parseDuration(raw: string): number | null {
  const s = (raw ?? '').trim().toLowerCase().replace(/\s+/g, '').replace(',', '.');
  if (s === '') return 0;
  const round = (h: number) => Math.round(h * 10000) / 10000;
  let m = /^(\d+):([0-5]?\d)$/.exec(s);
  if (m) return round(Number(m[1]) + Number(m[2]) / 60);
  m = /^(?:(\d+(?:\.\d+)?)h(?:rs?|ours?)?)?(?:(\d+)m(?:ins?|inutes?)?)?$/.exec(s);
  if (m && (m[1] || m[2])) return round(Number(m[1] ?? 0) + Number(m[2] ?? 0) / 60);
  m = /^\d+(?:\.\d+)?$/.exec(s);
  if (m) return round(Number(s));
  return null;
}

/** Hours as "h:mm" for compact cells: 0.0833 → "0:05", 1.5 → "1:30", 8 → "8:00". */
export function clockHours(h: number): string {
  const total = Math.round(h * 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
