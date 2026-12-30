import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';

import { AuthService } from '../auth/auth.service';
@Component({
  selector: 'app-work-items',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './work-items.component.html',
  styleUrls: ['./work-items.component.scss']
})
export class WorkItemsComponent {
  readonly auth = inject(AuthService);
}
