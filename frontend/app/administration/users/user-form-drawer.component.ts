import { Component, Input, Output, EventEmitter, OnInit, ChangeDetectorRef, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { DrawerModule } from 'primeng/drawer';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { MessageService } from 'primeng/api';
import { UsersService, User } from './users.service';
import { TeamsService } from '../../organization/teams/teams.service';
import { RolesService } from '../roles/roles.service';
import { errorMessage } from '../../my-work/my-work-format';
import { CalendarsService } from '../../organization/calendars/calendars.service';

@Component({
  selector: 'app-user-form-drawer',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, DrawerModule, ButtonModule, InputTextModule, SelectModule],
  template: `
    <p-drawer [(visible)]="visible" (onHide)="requestClose()" position="right" styleClass="!w-full md:!w-[500px] p-0" [closable]="false">
        <form *ngIf="form" [formGroup]="form" (ngSubmit)="save()" class="flex flex-col h-full bg-slate-50">
            <div class="px-6 py-4 bg-white border-b border-slate-200 flex justify-between items-center shrink-0">
                <h2 class="text-xl font-bold m-0 text-slate-800">{{ mode === 'edit' ? 'Edit User' : 'Add New User' }}</h2>
                <p-button icon="pi pi-times" styleClass="p-button-rounded p-button-text p-button-secondary" (onClick)="requestClose()"></p-button>
            </div>

            <div class="flex-1 overflow-y-auto p-6 flex flex-col gap-6">
                <div class="flex flex-col gap-4 bg-white p-5 rounded-lg border border-slate-200">
                    <h3 class="text-lg font-bold text-slate-700 m-0 border-b border-slate-100 pb-2">Profile</h3>
                    
                    <div class="grid grid-cols-2 gap-4">
                        <div class="flex flex-col gap-2">
                            <label class="text-sm font-semibold text-slate-700">First Name</label>
                            <input pInputText formControlName="firstName" />
                        </div>
                        <div class="flex flex-col gap-2">
                            <label class="text-sm font-semibold text-slate-700">Last Name</label>
                            <input pInputText formControlName="lastName" />
                        </div>
                    </div>
                    <div class="flex flex-col gap-2">
                        <label class="text-sm font-semibold text-slate-700">Email / login</label>
                        <input pInputText formControlName="email" type="text" autocomplete="off" />
                    </div>
                    <div class="flex flex-col gap-2">
                        <label class="text-sm font-semibold text-slate-700">{{ mode === 'edit' ? 'Set a new password' : 'Password' }}</label>
                        <input pInputText formControlName="newPassword" type="password" autocomplete="new-password"
                               [placeholder]="mode === 'edit' ? 'Leave blank to keep the current password' : 'At least 8 characters'" />
                        <small class="text-slate-500">{{ mode === 'edit' ? 'Setting one signs this user out everywhere. Share it with them securely.' : 'They sign in with this; share it securely. They can change it under Account.' }}</small>
                    </div>
                    <div class="grid grid-cols-2 gap-4">
                        <div class="flex flex-col gap-2">
                            <label class="text-sm font-semibold text-slate-700">Department</label>
                            <p-select formControlName="department" [options]="departments()" [editable]="true" styleClass="w-full" appendTo="body"></p-select>
                        </div>
                        <div class="flex flex-col gap-2">
                            <label class="text-sm font-semibold text-slate-700">Team</label>
                            <p-select formControlName="team" [options]="squads()" [editable]="true" styleClass="w-full" appendTo="body"></p-select>
                        </div>
                    </div>
                    <div class="flex flex-col gap-2">
                        <label class="text-sm font-semibold text-slate-700" for="user-manager">Manager</label>
                        <p-select inputId="user-manager" formControlName="manager" [options]="managers()" optionLabel="label" optionValue="value" [filter]="true" filterBy="label" placeholder="No manager" [showClear]="true" styleClass="w-full" appendTo="body"></p-select>
                        <small class="text-slate-500">Approves this person's leave and timesheets. Without a manager, administrators do.</small>
                    </div>
                    <div class="flex flex-col gap-2">
                        <label class="text-sm font-semibold text-slate-700">Holiday region</label>
                        <p-select formControlName="region" [options]="regions()" [editable]="true" placeholder="Global only" [showClear]="true" styleClass="w-full" appendTo="body"></p-select>
                        <small class="text-slate-500">Global holidays apply to everyone. Regional holidays on the Calendars page apply to people whose region matches.</small>
                    </div>
                </div>

                <div class="flex flex-col gap-2 bg-white p-5 rounded-lg border border-slate-200">
                    <h3 class="text-lg font-bold text-slate-700 m-0 border-b border-slate-100 pb-2">Roles</h3>
                    @for (r of roles.roles(); track r.id) {
                        <label class="flex items-start gap-2 text-sm cursor-pointer">
                            <input type="checkbox" class="mt-1" [checked]="roleIds().has(r.id)" (change)="toggleRole(r.id)">
                            <span><span class="font-semibold text-slate-700">{{ r.name }}</span>
                                @if (isAdminRole(r)) { <span class="ml-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200"><i class="pi pi-shield text-[8px]"></i> Administrator</span> }
                                @if (r.status === 'Inactive') { <span class="ml-1 text-[11px] text-slate-400">(inactive)</span> }
                                @if (r.description) { <span class="block text-xs text-slate-500">{{ r.description }}</span> }</span>
                        </label>
                    } @empty { <small class="text-slate-500">No roles yet. Create them under Roles &amp; Permissions.</small> }
                    <small class="text-slate-500">Roles with Administration create/edit/delete permission can change these admin settings.</small>
                    @if (error) { <div class="text-sm text-red-600 font-semibold">{{ error }}</div> }
                </div>
            </div>

            <div class="px-6 py-4 bg-white border-t border-slate-200 flex justify-end gap-3 shrink-0 rounded-b-lg">
                <p-button label="Cancel" severity="secondary" outlined="true" (onClick)="requestClose()"></p-button>
                <p-button [label]="mode === 'edit' ? 'Update User' : 'Create User'" severity="success" type="submit" [disabled]="form.invalid || isSaving" [loading]="isSaving"></p-button>
            </div>
        </form>
    </p-drawer>
  `
})
export class UserFormDrawerComponent implements OnInit {
    @Input() visible = false;
    @Output() visibleChange = new EventEmitter<boolean>();
    @Input() mode: 'create' | 'edit' = 'create';
    @Input() user: User | null = null;
    @Output() reload = new EventEmitter<void>();

    form!: FormGroup;
    isSaving = false;

    private calendars = inject(CalendarsService);
    roles = inject(RolesService);
    roleIds = signal<Set<string>>(new Set());
    error: string | null = null;

    toggleRole(id: string) { const s = new Set(this.roleIds()); s.has(id) ? s.delete(id) : s.add(id); this.roleIds.set(s); }
    isAdminRole(r: { status?: string; permissions?: { module: string; create: boolean; edit: boolean; delete: boolean }[] }) {
        return r.status !== 'Inactive' && !!r.permissions?.some(p => p.module === 'Administration' && (p.create || p.edit || p.delete));
    }

    constructor(private fb: FormBuilder, private usersService: UsersService, private teamsService: TeamsService, private msg: MessageService, private cdr: ChangeDetectorRef) {}

    departments = computed(() => {
        const teamDeps = this.teamsService.teams().map(t => t.department).filter(d => !!d);
        return [...new Set(teamDeps)]; 
    });

    squads = computed(() => {
        const teamNames = this.teamsService.teams().map(t => t.name).filter(n => !!n);
        return [...new Set(teamNames)];
    });

    /** Regions used by Calendars events (other than Global). */
    regions = signal<string[]>([]);

    private everyone = signal<User[]>([]);
    private editing = signal<User | null>(null);
    private name = (u: User) => `${u.firstName} ${u.lastName ?? ''}`.trim();
    /** The user the saved manager points to: by id, or by email or name on older records. */
    private currentManager = computed(() => {
        const m = this.editing()?.manager?.trim().toLowerCase();
        return m ? this.everyone().find(u => [u.id, u.email, this.name(u)].some(x => x?.toLowerCase() === m)) ?? null : null;
    });
    /** Active users other than this one, plus the current manager whatever it is. */
    managers = computed(() => {
        const me = this.editing(), current = this.currentManager();
        const out = this.everyone().filter(u => u.id !== me?.id && (u.status !== 'Inactive' || u === current))
            .map(u => ({ value: u.id!, label: this.name(u) + (u.status === 'Inactive' ? ' (inactive)' : '') })).sort((a, b) => a.label.localeCompare(b.label));
        if (me?.manager && !current) out.unshift({ value: me.manager, label: me.manager });
        return out;
    });

    private async loadPeople() {
        try { this.everyone.set(await this.usersService.allUsers()); } catch { this.everyone.set([]); }
        const c = this.form.get('manager')!;
        if (!c.dirty) c.setValue(this.currentManager()?.id ?? this.editing()?.manager ?? null);
    }

    ngOnInit() {
        this.initForm();
        this.calendars.events().then(es => this.regions.set([...new Set((es.map(e => e.region).filter(r => !!r && r.toLowerCase() !== 'global') as string[]))].sort()))
            .catch(() => this.regions.set([]));
    }

    initForm() {
        this.editing.set(this.mode === 'edit' ? this.user : null);
        this.form = this.fb.group({
            firstName: [this.user?.firstName || '', Validators.required],
            lastName: [this.user?.lastName || ''],
            email: [this.user?.email || '', [Validators.required, Validators.pattern(/^\S+$/)]],
            department: [this.user?.department || ''],
            team: [this.user?.team || ''],
            manager: [this.user?.manager || null],
            region: [this.user?.region || '', Validators.maxLength(120)],
            newPassword: ['', this.mode === 'create' ? [Validators.required, Validators.minLength(8)] : [Validators.minLength(8)]]
        });
        this.roleIds.set(new Set((this.user?.roles ?? []).map((r: { id: string }) => r.id)));
        this.error = null;
    }

    ngOnChanges() {
        if (this.visible) {
            this.initForm();
            this.loadPeople();
        }
    }

    requestClose() {
        this.visible = false;
        this.visibleChange.emit(this.visible);
    }

    async save() {
        if (this.form.invalid) return;
        this.isSaving = true;

        try {
            const { newPassword, ...rest } = this.form.value;
            const body = { ...rest, manager: rest.manager ?? '', ...(newPassword ? { newPassword } : {}), roles: [...this.roleIds()].map(id => ({ id })) };
            if (this.mode === 'create') {
                await this.usersService.createUser(body);
            } else if (this.user?.id) {
                await this.usersService.updateUser(this.user.id, body);
            }
            this.msg.add({ severity: 'success', summary: 'Success', detail: 'User saved successfully' });
            this.reload.emit();
            this.requestClose();
        } catch (e) {
            this.error = errorMessage(e);
            this.msg.add({ severity: 'error', summary: "Couldn't save", detail: this.error ?? undefined });
        } finally {
            this.isSaving = false;
            this.cdr.detectChanges();
        }
    }
}
