import { Injectable, signal, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface WorkItemType {
    id?: string;
    name: string;
    code: string;
    description: string;
    icon: string;
    defaultWf: string;
}

@Injectable({
  providedIn: 'root'
})
export class WorkItemTypesService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/work-item-types`;

  public itemTypes = signal<WorkItemType[]>([]);

  async loadItemTypes() {
      try {
          const res = await firstValueFrom(this.http.get<WorkItemType[]>(this.apiUrl));
          this.itemTypes.set(res || []);
      } catch (e) {
          console.error('Failed to load work item types', e);
      }
  }

  async createItemType(data: WorkItemType): Promise<WorkItemType> {
      const res = await firstValueFrom(this.http.post<WorkItemType>(this.apiUrl, data));
      this.itemTypes.update(arr => [...arr, res]);
      return res;
  }

  async updateItemType(id: string, data: WorkItemType): Promise<WorkItemType> {
      const res = await firstValueFrom(this.http.put<WorkItemType>(`${this.apiUrl}/${id}`, data));
      this.itemTypes.update(arr => arr.map(t => t.id === id ? res : t));
      return res;
  }
}
