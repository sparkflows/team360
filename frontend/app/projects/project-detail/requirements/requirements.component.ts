import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-requirements',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './requirements.component.html',
  styleUrls: ['./requirements.component.scss']
})
export class RequirementsComponent {
  requirements = [
    {
      id: 'REQ-1042',
      title: 'High-throughput Kafka Ingestion',
      desc: 'Partition skew rebalancer and sub-10ms ingress queue',
      module: 'Distributed Ingest',
      priority: 'P0 Blocker',
      priorityClass: 'blocker',
      state: 'Approved',
      owner: 'Sarah Chen',
      ownerInitials: 'SC',
      avatarClass: 'sc',
      selected: true,
      expanded: true
    },
    {
      id: 'REQ-1045',
      title: 'Multi-region Aurora DB Failover',
      desc: 'Sub-second quorum promotion across us-east-1 and eu-central-1',
      module: 'Ledger Storage',
      priority: 'P1 Critical',
      priorityClass: 'critical',
      state: 'Implementing',
      owner: 'Elena Vance',
      ownerInitials: 'EV',
      avatarClass: 'ev',
      selected: false,
      expanded: false
    },
    {
      id: 'REQ-1048',
      title: 'PCI-DSS Tokenization & Hardware HSM Encryption',
      desc: 'Envelope encryption with AWS CloudHSM Luna network partition',
      module: 'Security & Auth',
      priority: 'P1 High',
      priorityClass: 'high',
      state: 'Done',
      stateClass: 'done',
      owner: 'David Kim',
      ownerInitials: 'DK',
      avatarClass: 'dk',
      selected: false,
      expanded: false
    }
  ];
}
