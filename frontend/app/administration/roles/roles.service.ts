import { Injectable, signal, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Role } from './roles.model';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

@Injectable({
  providedIn: 'root'
})
export class RolesService {
  private http = inject(HttpClient);
  private backendUrl = `${environment.apiUrl}/roles`;

  // Local state holding the list of roles
  private rolesSignal = signal<Role[]>([]);
  
  // Public readonly observer
  readonly roles = this.rolesSignal.asReadonly();
  
  // Selected role for the detail view
  private selectedRoleSignal = signal<Role | null>(null);
  readonly selectedRole = this.selectedRoleSignal.asReadonly();

  // Search filter
  private searchQuerySignal = signal<string>('');
  
  // Computed property for filtered roles
  readonly filteredRoles = computed(() => {
    const query = this.searchQuerySignal().toLowerCase();
    const all = this.rolesSignal();
    if (!query) return all;
    return all.filter(r => r.name.toLowerCase().includes(query) || r.description?.toLowerCase().includes(query));
  });

  constructor() {
    this.refreshRoles();
  }

  async refreshRoles() {
    try {
      const dbRoles = await firstValueFrom(this.http.get<Role[]>(this.backendUrl));
      this.rolesSignal.set(dbRoles);
      
      // Keep selected role synced or initialize one
      const currentSelected = this.selectedRoleSignal();
      if (currentSelected) {
        const stillExists = dbRoles.find(r => r.id === currentSelected.id);
        this.selectedRoleSignal.set(stillExists || dbRoles[0] || null);
      } else {
        this.selectedRoleSignal.set(dbRoles[0] || null);
      }
    } catch (e) {
      console.error('Failed to load roles', e);
    }
  }

  setSearchQuery(query: string) {
    this.searchQuerySignal.set(query);
  }

  setSelectedRole(role: Role | null) {
      this.selectedRoleSignal.set(role);
  }

  async createRole(roleData: Omit<Role, 'id' | 'createdAt' | 'updatedAt' | 'userCount'>): Promise<Role> {
    try {
      const response = await firstValueFrom(this.http.post<Role>(this.backendUrl, roleData));
      this.rolesSignal.update(roles => [response, ...roles]);
      return response;
    } catch (e: any) {
      throw new Error(e.error?.message || 'Failed to create role');
    }
  }

  async updateRole(id: string, roleData: Partial<Role>): Promise<Role> {
    try {
      const response = await firstValueFrom(this.http.put<Role>(`${this.backendUrl}/${id}`, roleData));
      
      this.rolesSignal.update(roles => 
        roles.map(r => r.id === id ? response : r)
      );

      if (this.selectedRoleSignal()?.id === id) {
        this.selectedRoleSignal.set(response);
      }
      return response;
    } catch (e: any) {
      throw new Error(e.error?.message || 'Failed to update role');
    }
  }

  async deleteRole(id: string): Promise<void> {
    try {
      await firstValueFrom(this.http.delete(`${this.backendUrl}/${id}`));
      const newRoles = this.rolesSignal().filter(r => r.id !== id);
      this.rolesSignal.set(newRoles);

      if (this.selectedRoleSignal()?.id === id) {
          this.selectedRoleSignal.set(newRoles[0] || null);
      }
    } catch (e: any) {
      throw new Error(e.error?.message || 'Failed to delete role');
    }
  }
}
