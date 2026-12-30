import { Component, input, output } from '@angular/core';
import { Person, PersonRef } from './company.service';

/** Picks a user. A name without an account (e.g. from the Excel tracker) stays selectable until someone replaces it. */
@Component({
  selector: 'app-person-select',
  standalone: true,
  styles: `:host { display: contents; } select { width: 100%; padding: 6px 9px; border: 1px solid #cbd5e1; border-radius: 6px; background: #fff; font-size: 13px; font-weight: 400; color: #1e293b; }`,
  template: `
    <select [attr.aria-label]="label()" (change)="pick($any($event.target).value)">
      <option value="" [selected]="!personId() && !name()">{{ empty() }}</option>
      @if (name() && !known()) { <option value="?" selected>{{ name() }} ({{ personId() ? 'inactive' : 'no account' }})</option> }
      @for (p of people(); track p.id) { <option [value]="p.id" [selected]="p.id === personId()">{{ p.name }}</option> }
    </select>`
})
export class PersonSelectComponent {
  people = input.required<Person[]>();
  personId = input<string | null>(null);
  name = input<string | null>(null);
  label = input<string | null>(null);
  empty = input('Nobody');
  picked = output<PersonRef>();

  known() { return !!this.personId() && this.people().some(p => p.id === this.personId()); }
  pick(v: string) {
    if (v !== '?') this.picked.emit(v ? { id: v, name: this.people().find(p => p.id === v)?.name ?? null } : { id: null, name: null });
  }
}
