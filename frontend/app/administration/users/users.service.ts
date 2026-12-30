import { Injectable, signal, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface User {
    id?: string;
    firstName: string;
    lastName: string;
    email: string;
    organizationName?: string;
    teamFunction?: string;
    department?: string;
    team?: string;
    /** Holiday region; matches Calendars event regions. Blank = only Global holidays. */
    region?: string | null;
    /** The manager's user id; older records may hold an email or a name. */
    manager?: string | null;
    status?: string;
    lastActive?: string;
    roles?: any[];
}

export interface PageResponse<T> {
    content: T[];
    totalElements: number;
    totalPages: number;
    size: number;
    number: number;
}

@Injectable({
  providedIn: 'root'
})
export class UsersService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/users`;

  public users = signal<User[]>([]);
  public totalElements = signal<number>(0);

  async loadUsers(page: number, size: number, search: string = '') {
      let params = new HttpParams()
          .set('page', page)
          .set('size', size);
      
      if (search) {
          params = params.set('search', search);
      }

      try {
          const res = await firstValueFrom(this.http.get<PageResponse<User>>(this.apiUrl, { params }));
          this.users.set(res.content);
          this.totalElements.set(res.totalElements);
      } catch (e) {
          console.error('Failed to load users', e);
      }
  }

  /** Everyone, for pickers. */
  async allUsers(): Promise<User[]> {
      return (await firstValueFrom(this.http.get<PageResponse<User>>(this.apiUrl, { params: { page: 0, size: 2000 } }))).content;
  }

  async createUser(data: Partial<User>): Promise<User> {
      return await firstValueFrom(this.http.post<User>(this.apiUrl, data));
  }

  async updateUser(id: string, data: Partial<User>): Promise<User> {
      return await firstValueFrom(this.http.put<User>(`${this.apiUrl}/${id}`, data));
  }

  async toggleStatus(id: string): Promise<User> {
      return await firstValueFrom(this.http.put<User>(`${this.apiUrl}/${id}/activate`, {}));
  }

  async deleteUser(id: string): Promise<void> {
      return await firstValueFrom(this.http.delete<void>(`${this.apiUrl}/${id}`));
  }
}
