import { Component, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BuildInput } from './builds.service';

/** The build's own fields, shared by "New build" and "Edit". */
@Component({
  selector: 'app-build-form',
  standalone: true,
  imports: [FormsModule],
  template: `
    <div class="row">
      <label><span>Version <b>*</b></span>
        <input type="text" maxlength="80" placeholder="e.g. 3.2.0-rc1" [ngModel]="value().version" (ngModelChange)="set('version', $event)" /></label>
      <label><span>Environment</span>
        <input type="text" maxlength="80" placeholder="e.g. Staging" [attr.list]="'build-envs'" [ngModel]="value().environment" (ngModelChange)="set('environment', $event)" /></label>
      <datalist id="build-envs">@for (e of environments(); track e) { <option [value]="e"></option> }</datalist>
      <label><span>Branch or commit</span>
        <input type="text" maxlength="200" placeholder="Optional" [ngModel]="value().sourceRef" (ngModelChange)="set('sourceRef', $event)" /></label>
    </div>
    <label><span>Notes</span>
      <textarea rows="2" maxlength="5000" placeholder="What's new, what to test (optional)" [ngModel]="value().notes" (ngModelChange)="set('notes', $event)"></textarea></label>
  `,
  styleUrls: ['./builds.scss']
})
export class BuildFormComponent {
  value = model.required<BuildInput>();
  environments = input<string[]>([]);
  set(key: keyof BuildInput, v: string) { this.value.update(x => ({ ...x, [key]: v })); }
}
