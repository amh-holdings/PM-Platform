export const SERVICE_LABELS = {
  commercial: "Contracted scope",
  sourcing: "RFP and estimating",
  feasibility: "Feasibility",
  engineering: "Engineering",
  permitting: "Permitting",
  production: "Drawing production",
  oversight: "Owner oversight",
  construction: "Construction handoff",
  reporting: "Delivery reporting",
};

export type ServiceCode = keyof typeof SERVICE_LABELS;

type Definition = { label: string; services: ServiceCode[]; suggested: ServiceCode[] };

export const ENGAGEMENT_TYPES = {
  rapid_precon: {
    label: "Rapid Precon (configurable)",
    services: ["commercial", "sourcing", "feasibility", "engineering", "permitting", "production", "oversight", "reporting"],
    suggested: ["commercial", "feasibility"],
  },
  epc: {
    label: "EPC construction",
    services: ["commercial", "sourcing", "construction", "engineering", "permitting", "reporting"],
    suggested: ["commercial", "sourcing", "construction", "engineering", "permitting", "reporting"],
  },
  preconstruction: {
    label: "Complete preconstruction",
    services: ["commercial", "sourcing", "feasibility", "engineering", "permitting", "reporting"],
    suggested: ["commercial", "sourcing", "feasibility", "engineering", "permitting", "reporting"],
  },
  engineering_permitting: {
    label: "Engineering and permitting",
    services: ["commercial", "feasibility", "engineering", "permitting", "reporting"],
    suggested: ["commercial", "engineering", "permitting"],
  },
  rfp_estimating: {
    label: "RFP and estimating services",
    services: ["commercial", "sourcing", "reporting"],
    suggested: ["commercial", "sourcing"],
  },
  owner_representation: {
    label: "Owner's representation",
    services: ["commercial", "oversight", "reporting"],
    suggested: ["commercial", "oversight", "reporting"],
  },
  engineering_support: {
    label: "Engineering production support",
    services: ["commercial", "production", "engineering", "reporting"],
    suggested: ["commercial", "production"],
  },
} satisfies Record<string, Definition>;

export type EngagementType = keyof typeof ENGAGEMENT_TYPES;
export type OperatingCompany = "AHC" | "AMH";

export const OPERATING_COMPANIES = {
  AHC: "American Helios Constructors",
  AMH: "AMH Holdings",
} satisfies Record<OperatingCompany, string>;

export type ServiceEngagement = {
  id: string;
  opportunity_id: string | null;
  project_id: string | null;
  engagement_type: EngagementType;
  operating_company: OperatingCompany;
  service_codes: ServiceCode[];
  delivery_lead: string | null;
  scope_source: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export const MILESTONE_STATES = {
  planned: "Planned",
  working: "In progress",
  blocked: "Blocked",
  verified: "Verified",
};

export type ServiceMilestone = {
  engagement_id: string;
  milestone_key: string;
  label: string;
  service_code: ServiceCode;
  sequence: number;
  status: keyof typeof MILESTONE_STATES;
  assigned_to: string | null;
  due_on: string | null;
  evidence_url: string | null;
  note: string | null;
  verified_at: string | null;
  verified_by: string | null;
};

export function isEngagementType(value: string): value is EngagementType {
  return Object.prototype.hasOwnProperty.call(ENGAGEMENT_TYPES, value);
}

export function validEngagementServices(type: EngagementType, codes: string[]): codes is ServiceCode[] {
  const allowed: readonly string[] = ENGAGEMENT_TYPES[type].services;
  return codes.includes("commercial") && new Set(codes).size === codes.length && codes.every(code => allowed.includes(code));
}

export function engagementProgress(enabled: ServiceCode[], milestones: ServiceMilestone[]) {
  const active = milestones.filter(milestone => enabled.includes(milestone.service_code));
  return {
    total: active.length,
    completed: active.filter(milestone => milestone.status === "verified").length,
    blocked: active.filter(milestone => milestone.status === "blocked").length,
  };
}
