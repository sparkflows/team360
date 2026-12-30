export interface SquadLead {
    name: string;
    role: string;
    avatarInitials: string;
}

export interface HeadcountDetails {
    total: number;
    breakdown: string; // e.g. "8D/2Q/1A"
}

export interface CapacityLoad {
    percent: number;
    status: 'Overload' | 'Optimal' | 'Headroom';
}

export interface SprintVelocity {
    current: number;
    target: number;
    trendType: 'positive' | 'negative' | 'neutral';
    trendText: string; // e.g. "-25% lag"
}

export interface Reliability {
    percent: number;
    status: 'Warn' | 'Good' | 'Top' | 'High';
}

export interface WorkMix {
    feat: number; // percentage
    tech: number;
    hot: number;
}

export interface Team {
    id: string;
    name: string;
    badge: string; // e.g. "CRIT", "CORE", "SEC"
    badgeColor: string; // e.g. "red", "blue"
    lead: SquadLead;
    department: string;
    entity: string;
    headcount?: HeadcountDetails;
    capacity?: CapacityLoad;
    velocity?: SprintVelocity;
    reliability?: Reliability;
    workMix?: WorkMix;
    attention?: {
        text: string;
        type: 'error' | 'warning' | 'info' | 'success'; 
    };
}

