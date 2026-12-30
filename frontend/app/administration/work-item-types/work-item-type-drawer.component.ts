import { Component, Input, Output, EventEmitter, inject, OnChanges, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DrawerModule } from 'primeng/drawer';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { TextareaModule } from 'primeng/textarea';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { WorkItemTypesService } from './work-item-types.service';

@Component({
  selector: 'app-work-item-type-drawer',
  standalone: true,
  imports: [CommonModule, DrawerModule, ButtonModule, InputTextModule, TextareaModule, ReactiveFormsModule],
  template: `
    <p-drawer [(visible)]="visible" position="right" styleClass="!w-full md:!w-[450px] p-0" (onHide)="close()">
      <ng-template #header>
        <div class="flex items-center gap-2">
            <span class="w-8 h-8 rounded bg-indigo-50 text-primary flex items-center justify-center">
                <i class="pi pi-briefcase text-sm"></i>
            </span>
            <h2 class="text-base font-bold text-slate-800 m-0">{{ item ? 'Edit Work Item Type' : 'Add Work Item Type' }}</h2>
        </div>
      </ng-template>

      <div class="p-6 h-[calc(100vh-65px)] overflow-y-auto bg-slate-50 relative flex flex-col gap-6">
          <form [formGroup]="form" class="flex flex-col gap-5">
              
              <div class="flex flex-col gap-1.5">
                  <label class="text-xs font-bold text-slate-700 uppercase tracking-widest">Name</label>
                  <input pInputText formControlName="name" placeholder="e.g. Requirement, Bug..." class="w-full text-sm p-2 bg-white" />
              </div>

              <div class="flex flex-col gap-1.5">
                  <label class="text-xs font-bold text-slate-700 uppercase tracking-widest">Code Key</label>
                  <input pInputText formControlName="code" placeholder="e.g. REQ, BUG" class="w-full text-sm p-2 uppercase font-mono bg-white" />
              </div>

              <div class="flex flex-col gap-1.5">
                  <label class="text-xs font-bold text-slate-700 uppercase tracking-widest">Description</label>
                  <textarea pTextarea formControlName="description" rows="3" placeholder="Describe this item type..." class="w-full text-sm p-2 bg-white"></textarea>
              </div>

              <div class="flex flex-col gap-1.5">
                  <label class="text-xs font-bold text-slate-700 uppercase tracking-widest">Icon (PrimeIcons)</label>
                  <input pInputText formControlName="icon" placeholder="e.g. pi-file" class="w-full text-sm p-2 bg-white" />
              </div>

              <p class="text-xs text-slate-500 m-0">Every work item type follows the built-in work item workflow (To Do → In Progress → In Review → Done, plus Blocked).</p>

          </form>
          
          <!-- Bottom actions -->
          <div class="mt-auto pt-6 border-t border-slate-200 flex justify-end gap-3 sticky bottom-0 bg-slate-50">
              <p-button label="Cancel" [text]="true" severity="secondary" size="small" (onClick)="close()"></p-button>
              <p-button label="Save Type" icon="pi pi-check" size="small" (onClick)="save()" [disabled]="form.invalid || loading" [loading]="loading"></p-button>
          </div>
      </div>
    </p-drawer>
  `
})
export class WorkItemTypeDrawerComponent implements OnChanges {
    @Input() visible = false;
    @Input() item: any | null = null;
    @Output() visibleChange = new EventEmitter<boolean>();
    @Output() reload = new EventEmitter<void>();

    private fb = inject(FormBuilder);
    private service = inject(WorkItemTypesService);

    loading = false;


    form = this.fb.group({
        name: ['', Validators.required],
        code: ['', Validators.required],
        description: ['', Validators.required],
        icon: ['pi-file', Validators.required],
        defaultWf: ['Work item']
    });

    ngOnChanges(changes: SimpleChanges) {
        if (changes['item'] && this.item) {
            this.form.patchValue(this.item);
        } else if (changes['visible'] && this.visible && !this.item) {
            this.form.reset({ icon: 'pi-file', defaultWf: 'Work item' });
        }
    }

    close() {
        this.visible = false;
        this.visibleChange.emit(false);
    }

    async save() {
        if (this.form.invalid) return;
        this.loading = true;
        try {
            if (this.item && this.item.id) {
                await this.service.updateItemType(this.item.id, this.form.value as any);
            } else {
                await this.service.createItemType(this.form.value as any);
            }
            this.reload.emit();
            this.close();
        } catch (e) {
            console.error('Failed to save', e);
        } finally {
            this.loading = false;
        }
    }
}
