import { Component, input, signal } from '@angular/core';

/** "5 · Ann, Ben, Cid, Dan +1 more" with a button to see everyone. */
@Component({
  selector: 'app-more-list',
  standalone: true,
  styles: `:host { display: block; min-width: 160px; max-width: 320px; } button { color: #4338ca; font-weight: 600; font-size: 12px; background: none; border: 0; padding: 0; margin-left: 4px; cursor: pointer; } button:hover { text-decoration: underline; } span { color: #64748b; }`,
  template: `
    @if (items().length) {
      <b>{{ items().length }}</b> <span> · {{ (open() ? items() : items().slice(0, 4)).join(', ') }}</span>
      @if (items().length > 4) { <button type="button" [attr.aria-expanded]="open()" (click)="open.set(!open())">{{ open() ? 'Show fewer' : '+' + (items().length - 4) + ' more' }}</button> }
    } @else { <span>{{ none() }}</span> }`
})
export class MoreListComponent {
  items = input.required<string[]>();
  none = input('None');
  open = signal(false);
}
