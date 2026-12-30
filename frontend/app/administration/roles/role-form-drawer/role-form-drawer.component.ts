import { Component, Input, Output, EventEmitter, OnChanges, SimpleChanges, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { DrawerModule } from 'primeng/drawer';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { TextareaModule } from 'primeng/textarea';
import { ToggleSwitchModule } from 'primeng/toggleswitch';
import { ConfirmationService, MessageService } from 'primeng/api';
import { Role, Permission, MODULES, HOME_PAGES, normalizePermissions } from '../roles.model';
import { RolesService } from '../roles.service';
import { PermissionMatrixComponent } from '../permission-matrix/permission-matrix.component';

export type DrawerMode = 'create' | 'edit' | 'duplicate';

@Component({
  selector: 'app-role-form-drawer',
  standalone: true,
  imports: [
      CommonModule, 
      ReactiveFormsModule, 
      DrawerModule, 
      ButtonModule, 
      InputTextModule, 
      TextareaModule, 
      ToggleSwitchModule,
      PermissionMatrixComponent
  ],
  template: `
    <p-drawer [(visible)]="visible" (onHide)="onHide()" position="right" styleClass="!w-full md:!w-[800px] lg:!w-[1000px] p-0" [closable]="false">
        <form *ngIf="form" [formGroup]="form" (ngSubmit)="save()" class="flex flex-col h-full bg-slate-50">
           
           <!-- Header -->
           <div class="px-6 py-4 bg-white border-b border-slate-200 flex justify-between items-center shrink-0">
               <div>
                   <h2 class="text-xl font-bold m-0 text-slate-800">{{drawerTitle}}</h2>
                   <p class="text-sm text-slate-500 m-0 mt-1">{{drawerSubtitle}}</p>
               </div>
               <p-button icon="pi pi-times" styleClass="p-button-rounded p-button-text p-button-secondary" (onClick)="requestClose()"></p-button>
           </div>

           <!-- Body -->
           <div class="flex-1 overflow-y-auto p-6 flex flex-col gap-6">
               
               <!-- Role Information Section -->
               <div class="flex flex-col gap-4 bg-white p-5 rounded-lg border border-slate-200 shadow-sm">
                   <h3 class="text-lg font-bold text-slate-700 m-0 border-b border-slate-100 pb-2">Role Information</h3>
                   
                   <div class="flex items-center justify-between" *ngIf="isSystemRole && mode === 'edit'">
                       <span class="px-2 py-1 text-xs font-bold rounded bg-blue-50 text-blue-700 border border-blue-100">System Role</span>
                       <span class="text-xs text-slate-500"><i class="pi pi-lock text-[10px]"></i> System role properties are protected.</span>
                   </div>

                   <!-- Name -->
                   <div class="flex flex-col gap-2">
                       <label class="text-sm font-semibold text-slate-700">Role Name <span class="text-red-500">*</span></label>
                       <input pInputText formControlName="name" placeholder="Enter role name" [readonly]="isSystemRole && mode === 'edit'"/>
                       <small class="text-red-500" *ngIf="form.get('name')?.invalid && form.get('name')?.touched">Role name is required.</small>
                   </div>
                   
                   <!-- Description -->
                   <div class="flex flex-col gap-2">
                       <label class="text-sm font-semibold text-slate-700">Description</label>
                       <textarea pInputTextarea formControlName="description" rows="3" placeholder="Describe the purpose of this role" [readonly]="isSystemRole && mode === 'edit'"></textarea>
                   </div>

                   <div class="flex flex-col gap-2">
                       <label class="text-sm font-semibold text-slate-700">Home page</label>
                       <select formControlName="homePage" class="px-3 py-2 border border-slate-300 rounded-md bg-white text-sm">
                           @for (h of homePages; track h.path) { <option [value]="h.path">{{ h.label }}{{ canView(h.module) ? '' : ' (needs View on ' + h.module + ')' }}</option> }
                       </select>
                       <small class="text-slate-500">Where people land after signing in or switching to this role.</small>
                   </div>

                   <!-- Status & Type -->
                   <div class="flex gap-8 mt-2">
                       <div class="flex flex-col gap-2">
                           <label class="text-sm font-semibold text-slate-700">Status</label>
                           <div class="flex items-center gap-2">
                               <p-toggleswitch formControlName="statusActive"></p-toggleswitch>
                               <span class="text-sm text-slate-600">{{form.get('statusActive')?.value ? 'Active' : 'Inactive'}}</span>
                           </div>
                       </div>
                       
                       <div class="flex flex-col gap-2">
                           <label class="text-sm font-semibold text-slate-700">Role Type</label>
                           <span class="text-sm text-slate-600 font-medium py-1 px-3 bg-slate-100 rounded inline-block border border-slate-200">{{form.get('type')?.value}}</span>
                       </div>
                   </div>
               </div>

               <!-- Permissions Section -->
               <div class="flex flex-col gap-4 bg-white p-5 rounded-lg border border-slate-200 shadow-sm">
                   <div class="flex justify-between items-center border-b border-slate-100 pb-2">
                       <h3 class="text-lg font-bold text-slate-700 m-0">Permissions</h3>
                       <span class="text-xs font-bold px-2 py-1 bg-indigo-50 text-indigo-700 rounded">{{selectedPermissionsCount}} permissions selected</span>
                   </div>
                   
                   <!-- Interactive Matrix -->
                   <app-permission-matrix [permissions]="permissionsDraft" [editMode]="true"></app-permission-matrix>
               </div>

           </div>

           <!-- Footer -->
           <div class="px-6 py-4 bg-white border-t border-slate-200 flex justify-end gap-3 shrink-0">
               <p-button label="Cancel" severity="secondary" outlined="true" (onClick)="requestClose()"></p-button>
               <p-button [label]="mode === 'edit' ? 'Save Changes' : 'Create Role'" severity="success" type="submit" [disabled]="form.invalid || isSaving" [loading]="isSaving"></p-button>
           </div>

        </form>
    </p-drawer>
  `
})
export class RoleFormDrawerComponent implements OnChanges {
    @Input() visible = false;
    @Output() visibleChange = new EventEmitter<boolean>();
    
    @Input() mode: DrawerMode = 'create';
    @Input() roleToEdit: Role | null = null;
    
    form!: FormGroup;
    permissionsDraft: Permission[] = [];
    readonly homePages = HOME_PAGES;
    canView(module: string) { return !!this.permissionsDraft?.find(p => p.module === module)?.view; }
    isSaving = false;
    initialFormValueStr = '';
    initialPermsStr = '';

    constructor(
        private fb: FormBuilder,
        private rolesService: RolesService,
        private messageService: MessageService,
        private confirmationService: ConfirmationService
    ) {}

    ngOnChanges(changes: SimpleChanges) {
        if (changes['visible'] && changes['visible'].currentValue) {
            this.initForm();
        }
    }

    get isSystemRole(): boolean {
        return this.form?.get('type')?.value === 'System Role';
    }

    get drawerTitle(): string {
        if (this.mode === 'create') return 'Create Role';
        if (this.mode === 'duplicate') return 'Duplicate Role';
        return 'Edit Role';
    }

    get drawerSubtitle(): string {
        if (this.mode === 'edit' && this.roleToEdit) return this.roleToEdit.name;
        if (this.mode === 'create') return 'Create a role and configure its permissions.';
        return 'Duplicate and configure an existing role.';
    }

    get selectedPermissionsCount(): number {
        return this.permissionsDraft.reduce((acc, p) => 
            acc + (p.view?1:0) + (p.create?1:0) + (p.edit?1:0) + (p.delete?1:0) + (p.assign?1:0) + (p.approve?1:0), 0
        );
    }

    initForm() {
        let defaultType = 'Custom Role';
        
        let initialValues = {
            name: '',
            description: '',
            statusActive: true,
            type: defaultType
        };

        if (this.roleToEdit) {
            this.permissionsDraft = normalizePermissions(this.roleToEdit.permissions);
            
            initialValues = {
                name: this.mode === 'duplicate' ? `${this.roleToEdit.name} Copy` : this.roleToEdit.name,
                description: this.roleToEdit.description,
                statusActive: this.roleToEdit.status === 'Active',
                type: this.mode === 'duplicate' ? 'Custom Role' : this.roleToEdit.type
            };
        } else {
            // Fresh create
            this.permissionsDraft = MODULES.map(moduleName => ({
                 module: moduleName,
                 view: false,
                 create: false,
                 edit: false,
                 delete: false,
                 assign: false,
                 approve: false
            }));
        }

        this.form = this.fb.group({
            name: [initialValues.name, Validators.required],
            description: [initialValues.description],
            homePage: [this.roleToEdit?.homePage || '/dashboard'],
            statusActive: [{value: initialValues.statusActive, disabled: initialValues.type === 'System Role' && this.mode === 'edit'}],
            type: [{value: initialValues.type, disabled: true}]
        });

        // Store baseline state for dirty checking
        setTimeout(() => {
            this.initialFormValueStr = JSON.stringify(this.form.getRawValue());
            this.initialPermsStr = JSON.stringify(this.permissionsDraft);
        }, 50);
    }

    get isDirty(): boolean {
        if (!this.form) return false;
        return this.initialFormValueStr !== JSON.stringify(this.form.getRawValue()) || 
               this.initialPermsStr !== JSON.stringify(this.permissionsDraft);
    }

    requestClose() {
        if (this.isDirty) {
            this.confirmationService.confirm({
                message: 'You have unsaved changes. Do you want to discard them?',
                header: 'Discard changes?',
                icon: 'pi pi-exclamation-triangle',
                acceptLabel: 'Discard Changes',
                rejectLabel: 'Keep Editing',
                acceptButtonStyleClass: 'p-button-danger',
                rejectButtonStyleClass: 'p-button-secondary p-button-outlined',
                accept: () => {
                    this.close();
                }
            });
        } else {
            this.close();
        }
    }

    close() {
        this.visible = false;
        this.visibleChange.emit(this.visible);
    }
    
    onHide() {
        // Just syncs the variable if user clicks outside if allowed
        this.visibleChange.emit(this.visible);
    }

    async save() {
        if (this.form.invalid) return;

        this.isSaving = true;
        const vals = this.form.getRawValue();
        const payload = {
            name: vals.name,
            description: vals.description,
            status: vals.statusActive ? 'Active' : 'Inactive' as 'Active'|'Inactive',
            type: vals.type,
            homePage: vals.homePage,
            permissions: this.permissionsDraft
        };

        try {
            if (this.mode === 'edit' && this.roleToEdit) {
                await this.rolesService.updateRole(this.roleToEdit.id, payload);
                this.messageService.add({ severity: 'success', summary: 'Success', detail: 'Role updated successfully.' });
            } else {
                await this.rolesService.createRole(payload);
                this.messageService.add({ severity: 'success', summary: 'Success', detail: `Role ${this.mode === 'duplicate' ? 'duplicated' : 'created'} successfully.` });
            }
            
            // Bypass dirty check
            this.initialFormValueStr = JSON.stringify(this.form.getRawValue());
            this.initialPermsStr = JSON.stringify(this.permissionsDraft);
            this.close();
            
        } catch (err: any) {
            this.messageService.add({ severity: 'error', summary: 'Error', detail: err.message || 'An error occurred' });
        } finally {
            this.isSaving = false;
        }
    }
}
