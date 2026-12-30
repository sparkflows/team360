import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-audit',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './audit.component.html',
  styleUrls: ['./audit.component.scss']
})
export class AuditComponent {
  events = [
    { type: 'override', icon: 'pi pi-ban', time: 'Today - 10:42 AM EST', title: 'Executive Contractor Authorization ($18,000)', badge: 'GOVERNANCE OVERRIDE', desc: 'Authorized emergency budget envelope for Kafka SWAT contractor to resolve schema serialization bottleneck on REQ-1042.', user: 'Elena Vance', role: 'VP Engineering', initials: 'EV', extraInfo: 'TITAN-3310 - RSK-409', sig: 'a8f93c72b03e44da' },
    { type: 'blocker', icon: 'pi pi-exclamation-triangle', time: 'Today - 08:15 AM EST', title: 'Flagged P0 Blocker on TITAN-3310', badge: 'P0 BLOCKED', desc: 'Marked TITAN-3310 as BLOCKED. Reason: Partition key rebalancing logic incompatible with Kraft Avro registry. Added note: "Downstream settlement engine failing parity check."', actualHours: '40.0h -> 54.0h (+14h Overrun)', user: 'Sarah Chen', role: 'Staff Distributed Systems Architect', initials: 'SC', revHash: '9940b2a...' },
    { type: 'repo', icon: 'pi pi-github', time: 'Yesterday - 04:50 PM EST', title: 'Opened PR #412: tls-handshake-threadpool-fix', badge: 'CI/CD LINEAGE', desc: 'Commit git:e4b091f: "Mitigate memory leak in TLS handshake threadpool under 80k RPS"', user: 'Alex Rivera', role: 'via GitHub App', initials: 'AR', linked: 'TITAN-3298', status: 'CI Matrix Status: Passed (32/32 tests)', pgp: true },
    { type: 'update', icon: 'pi pi-sliders-h', time: 'Yesterday - 02:10 PM EST', title: 'Updated Acceptance Criteria on REQ-1048 (HSM Encryption)', badge: 'REQUIREMENT REVISION', desc: 'Marked AC-3 (Zero uncommitted offset data loss during failover) as VALIDATED in staging zone.', user: 'Marcus Brody', role: 'FinTech Delivery Lead', initials: 'MB', app: 'David Kim', diff: '+3 -1 (v2.4)' }
  ];
}
