import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-risks',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './risks.component.html',
  styleUrls: ['./risks.component.scss']
})
export class RisksComponent {
  risks = [
    { id: 'TITAN-3310', severity: 'P0 CRIT', title: 'Kafka Serialization Schema Drift', category: 'Technical', prob: '95% / Catastrophic', exposure: '$250,000/wk', owner: 'Sarah Chen', ownerInitials: 'SC' },
    { id: 'TITAN-3315', severity: 'P0 CRIT', title: 'ISO8583 Field 54A Subfield Segfault', category: 'Technical', prob: '85% / Critical', exposure: '$120,000', owner: 'David Kim', ownerInitials: 'DK' },
    { id: 'EXP-192', severity: 'P1 HIGH', title: 'Staff Arch Single Point of Failure (SPOF)', category: 'Schedule', prob: '75% / Catastrophic', exposure: '$50,000', owner: 'Elena Vance', ownerInitials: 'EV' },
    { id: 'VND-082', severity: 'P1 HIGH', title: 'Apex Clearing Sandbox UAT Environment Lag', category: 'Vendor', prob: '60% / Critical', exposure: '$140,000', owner: 'Marcus Roy', ownerInitials: 'MR' }
  ];
}
