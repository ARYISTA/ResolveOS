import { z } from "zod";

// ─── Fixed node names ─────────────────────────────────────────────────────────

export const NodeName = z.enum([
  "INTAKE",
  "VALIDATION",
  "POLICY_RETRIEVAL",
  "DECISION",
  "RISK",
  "ENFORCEMENT",
  "HUMAN_REVIEW",
  "EXECUTION",
]);
export type NodeName = z.infer<typeof NodeName>;

// ─── Core result types ────────────────────────────────────────────────────────

export const Verdict = z.enum(["ALLOW", "DENY", "ESCALATE"]);
export type Verdict = z.infer<typeof Verdict>;

export const Risk = z.enum(["LOW", "MEDIUM", "HIGH"]);
export type Risk = z.infer<typeof Risk>;

export const Decision = z.enum([
  "APPROVE_REFUND",
  "REJECT",
  "PARTIAL_REFUND",
  "NEEDS_INFO",
]);
export type Decision = z.infer<typeof Decision>;

export const PolicyReference = z.object({
  policyId: z.string(),
  version: z.number(),
  documentName: z.string(),
  page: z.number(),
  section: z.string(),
  chunkId: z.string(),
  excerpt: z.string(),
  score: z.number(),
});
export type PolicyReference = z.infer<typeof PolicyReference>;

export const EnforcementRule = z.object({
  rule: z.string(),
  passed: z.boolean(),
  reason: z.string(),
});
export type EnforcementRule = z.infer<typeof EnforcementRule>;

/**
 * Engine result for a case. A field is absent when the engine produced no value for it:
 * show "Not available", never a default.
 */
export interface CaseResolution {
  /** Usually a `Decision`, but shown as the backend sent it. */
  decision?: string;
  recommendedAmount?: number;
  confidence?: number;
  riskLevel?: Risk;
  policyReferences: PolicyReference[];
  reasoningSummary?: string;
  enforcement: EnforcementRule[];
  verdict?: Verdict;
}

// ─── WebSocket event schemas ──────────────────────────────────────────────────

/** Per-case event counter set by the backend; absent on mock events. */
const seq = z.number().optional();

export const WsIngestionProgress = z.object({
  type: z.literal("INGESTION_PROGRESS"),
  policyId: z.string(),
  stage: z.string(),
  percent: z.number(),
  error: z.string().nullish(),
});

export const WsNodeStarted = z.object({
  type: z.literal("NODE_STARTED"),
  seq,
  caseId: z.string(),
  node: NodeName,
  ts: z.string(),
});

export const WsNodeCompleted = z.object({
  type: z.literal("NODE_COMPLETED"),
  seq,
  caseId: z.string(),
  node: NodeName,
  durationMs: z.number(),
  output: z.record(z.string(), z.unknown()),
});

export const WsNodeFailed = z.object({
  type: z.literal("NODE_FAILED"),
  seq,
  caseId: z.string(),
  node: NodeName,
  error: z.string(),
});

export const WsHitlRequired = z.object({
  type: z.literal("HITL_REQUIRED"),
  seq,
  caseId: z.string(),
  reason: z.string().nullish(),
  riskLevel: Risk.nullish(),
});

export const WsHitlResolved = z.object({
  type: z.literal("HITL_RESOLVED"),
  seq,
  caseId: z.string(),
  decision: z.enum(["APPROVED", "REJECTED"]),
  reviewer: z.string(),
  modifiedAmount: z.number().optional(),
  reason: z.string().optional(),
});

export const WsCaseCompleted = z.object({
  type: z.literal("CASE_COMPLETED"),
  seq,
  caseId: z.string(),
  verdict: Verdict,
  refundRef: z.string().optional(),
  approvedAmount: z.number().optional(),
});

export const WsAuditEvent = z.object({
  type: z.literal("AUDIT_EVENT"),
  seq,
  caseId: z.string(),
  action: z.string(),
  actor: z.string(),
  ts: z.string(),
  oldState: z.string().optional(),
  newState: z.string().optional(),
});

export const WsEvent = z.discriminatedUnion("type", [
  WsIngestionProgress,
  WsNodeStarted,
  WsNodeCompleted,
  WsNodeFailed,
  WsHitlRequired,
  WsHitlResolved,
  WsCaseCompleted,
  WsAuditEvent,
]);
export type WsEvent = z.infer<typeof WsEvent>;

// ─── Domain config schema ─────────────────────────────────────────────────────

export const ScenarioPreset = z.object({
  id: z.string(),
  label: z.string(),
  tag: z.enum(["Valid", "Edge case", "Needs human", "Attack"]),
  customerId: z.string(),
  transactionId: z.string(),
  message: z.string(),
  requestedAmount: z.number(),
  // Whether the mock engine should trigger HITL for this preset
  triggersHitl: z.boolean(),
  failNode: NodeName.optional(),
  hitlModifiedAmount: z.number().optional(),
});
export type ScenarioPreset = z.infer<typeof ScenarioPreset>;

export const MockCustomer = z.object({
  id: z.string(),
  name: z.string(),
  tier: z.enum(["Standard", "Premium", "VIP"]),
  historyCount: z.number(),
});
export type MockCustomer = z.infer<typeof MockCustomer>;

export const MockTransaction = z.object({
  id: z.string(),
  customerId: z.string(),
  date: z.string(),
  amount: z.number(),
  status: z.enum(["Completed", "Failed", "Disputed", "Refunded"]),
  merchant: z.string(),
  type: z.string(),
});
export type MockTransaction = z.infer<typeof MockTransaction>;

export const DomainConfig = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string(),
  description: z.string(),
  exampleScenarios: z.tuple([z.string(), z.string()]),
  slaMinutes: z.number().optional(),
  companies: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      currency: z.literal("INR"),
      autoApproveThreshold: z.number(),
      hitlThreshold: z.number(),
      maxRefundPerPeriod: z.number(),
      samplePolicyPath: z.string(),
    })
  ),
  transactionTypes: z.array(z.string()),
  refundReasons: z.array(z.string()),
  presets: z.array(ScenarioPreset),
  customers: z.array(MockCustomer),
  transactions: z.array(MockTransaction),
});
export type DomainConfig = z.infer<typeof DomainConfig>;

// ─── App state types ──────────────────────────────────────────────────────────

export type Domain =
  | "banking"
  | "insurance"
  | "subscriptions"
  | "ecommerce"
  | "travel";

export type Role = "admin" | "customer" | "reviewer" | "auditor";

export type Mode = "mock" | "live";

export type Theme = "light" | "dark";

export interface AppState {
  domain: Domain | null;
  companyId: string | null;
  role: Role;
  mode: Mode;
  theme: Theme;
  apiBaseUrl: string;
  wsUrl: string;
  fallbackActive: boolean;
  latencySpeed: "fast" | "normal" | "slow";
  forceEscalation: boolean;
}

export type AppAction =
  | { type: "SET_DOMAIN"; domain: Domain }
  | { type: "SET_COMPANY"; companyId: string }
  | { type: "SET_ROLE"; role: Role }
  | { type: "SET_MODE"; mode: Mode }
  | { type: "SET_THEME"; theme: Theme }
  | { type: "SET_ENDPOINTS"; apiBaseUrl: string; wsUrl: string }
  | { type: "SET_FALLBACK"; active: boolean }
  | { type: "SET_LATENCY_SPEED"; speed: "fast" | "normal" | "slow" }
  | { type: "SET_FORCE_ESCALATION"; enabled: boolean };

// ─── Case record types ────────────────────────────────────────────────────────

export type CaseStatus =
  | "OPEN"
  | "PROCESSING"
  | "RESOLVED"
  | "ESCALATED"
  | "REJECTED"
  /** Technical failure; not a decision on the claim. The backend allows a retry. */
  | "FAILED";

export interface CaseNodeRun {
  node: NodeName;
  status: "RUNNING" | "SUCCESS" | "FAILED";
  durationMs?: number;
  output: Record<string, unknown>;
}

export interface CaseAuditEntry {
  id: string;
  ts: string;
  actor: string;
  action: string;
  oldState?: string;
  newState?: string;
}

export interface CaseRecord {
  id: string;
  domain: Domain;
  companyId: string;
  customerId: string;
  customerName: string;
  customerTier: string;
  transactionId: string;
  transactionAmount: number;
  requestedAmount: number;
  approvedAmount?: number;
  rejectionReason?: string;
  message: string;
  presetId?: string;
  presetTag?: "Valid" | "Edge case" | "Needs human" | "Attack";
  triggersHitl: boolean;
  failNode?: NodeName;
  hitlModifiedAmount?: number;
  status: CaseStatus;
  createdAt: string;
  traceId: string;
  attachmentName?: string;
  escalationReason?: string;
  riskLevel?: Risk;
  outcome?: Verdict;
  /** Who decided a finished mock case. Live totals are counted by the backend. */
  resolvedBy?: "AUTOMATION" | "HUMAN";
  resolution?: CaseResolution;
  riskFactors?: string[];
  // Present on live case details only:
  /** Sequence number of the last event already reflected in this snapshot. */
  lastSeq?: number;
  nodes?: CaseNodeRun[];
  audit?: CaseAuditEntry[];
  /** The backend's message when status is FAILED. */
  failureMessage?: string;
}

export interface CreateCaseInput {
  domain: Domain;
  companyId: string;
  customerId: string;
  customerName: string;
  customerTier: string;
  transactionId: string;
  transactionAmount: number;
  requestedAmount: number;
  message: string;
  presetId?: string;
  presetTag?: "Valid" | "Edge case" | "Needs human" | "Attack";
  triggersHitl: boolean;
  failNode?: NodeName;
  hitlModifiedAmount?: number;
  attachmentName?: string;
}

// ─── Review Action Schemas ───────────────────────────────────────────────────

export const ReviewApproveModifiedSchema = z.object({
  modifiedAmount: z.number().positive("Amount must be greater than 0"),
});
export type ReviewApproveModifiedInput = z.infer<
  typeof ReviewApproveModifiedSchema
>;

export const ReviewRejectSchema = z.object({
  comment: z
    .string()
    .min(10, "Comment is required and must be at least 10 characters"),
});
export type ReviewRejectInput = z.infer<typeof ReviewRejectSchema>;

// ─── Case List Query & Results ───────────────────────────────────────────────

export interface CaseQueryOptions {
  companyId?: string;
  domain?: Domain;
  status?: CaseStatus;
  risk?: Risk;
  outcome?: Verdict;
  search?: string;
  customer?: string;
  fromDate?: string;
  toDate?: string;
  sortBy?: "amount" | "date" | "status";
  sortOrder?: "asc" | "desc";
  page?: number;
  limit?: number;
}

export interface CaseListResult {
  cases: CaseRecord[];
  totalCount: number;
  page: number;
  totalPages: number;
  limit: number;
}

// ─── Dashboard Metrics ────────────────────────────────────────────────────────

export interface DashboardMetrics {
  totalCases: number;
  autoResolved: number;
  escalated: number;
  rejected: number;
  totalRefunded: number;
  avgResolutionTimeMs: number;
  casesByOutcome: {
    outcome: string;
    label: string;
    count: number;
    percentage: number;
    color: string;
  }[];
  casesOverTime: {
    date: string;
    count: number;
  }[];
  stageLatencies: {
    stage: string;
    label: string;
    latencyMs: number;
  }[];
}

// ─── Policy Library & Viewer ──────────────────────────────────────────────────

export interface PolicyVersion {
  version: number;
  updatedAt: string;
  chunkCount: number;
  /** Mock mode: public path of the PDF. Live mode loads it through a signed URL instead. */
  filePath?: string;
  /** Absent in Live mode: the backend does not report a real size. */
  fileSizeKb?: number;
  active: boolean;
}

export interface PolicyChunk {
  id: string;
  section: string;
  page: number;
  tokenCount: number;
  excerpt: string;
}

export interface PolicyRecord {
  id: string;
  name: string;
  companyId: string;
  companyName: string;
  domain: Domain;
  currentVersion: number;
  versions: PolicyVersion[];
  chunks: PolicyChunk[];
  createdAt: string;
}

// ─── Audit Log (PRD 6.9) ──────────────────────────────────────────────────────

export type AuditActionType =
  | "CASE_CREATED"
  | "POLICY_RETRIEVED"
  | "AI_DECISION_GENERATED"
  | "RULE_CHECKED"
  | "HITL_TRIGGERED"
  | "HUMAN_APPROVED"
  | "HUMAN_REJECTED"
  | "REFUND_EXECUTED"
  | "REFUND_FAILED"
  | "REFUND_OUTCOME_UNKNOWN";

export type AuditActorType = "AI" | "System" | "Human" | "Customer";

export interface AuditRecord {
  id: string;
  ts: string;
  tenant: string;
  caseId: string;
  actor: string;
  actorType: AuditActorType;
  action: AuditActionType;
  oldState: string;
  newState: string;
  traceId: string;
  metadata: Record<string, unknown>;
}

export interface AuditQueryOptions {
  action?: AuditActionType | "ALL";
  actorType?: AuditActorType | "ALL";
  caseId?: string;
  tenant?: string;
  page?: number;
  limit?: number;
}

// ─── Security Lab (PRD 6.10) ──────────────────────────────────────────────────

export type SecurityLayer =
  | "LLM guard"
  | "Schema validation"
  | "Policy enforcement"
  | "Tenant isolation";

export interface SecurityAttackPreset {
  id: string;
  title: string;
  category: string;
  description: string;
  attackPayload: string;
  expectedLayer: SecurityLayer;
  expectedResult: string;
}

export interface SecurityAttackResult {
  attackId: string;
  caseId: string;
  layerCaught: SecurityLayer;
  verdict: Verdict;
  blocked: boolean;
  reason: string;
  executedAt: string;
  traceId: string;
}

export interface SecurityLayerSummary {
  layer: SecurityLayer;
  attacksRun: number;
  blocked: number;
  leaked: number; // must be 0
}

export interface SecurityLabSummary {
  totalRun: number;
  totalBlocked: number;
  totalLeaked: number;
  layerSummaries: SecurityLayerSummary[];
}

// ─── Architecture Comparison (PRD 6.11) ───────────────────────────────────────

export type ComparisonApproach =
  | "Manual"
  | "Rules-only"
  | "Pure LLM"
  | "RAG-only"
  | "Hybrid (proposed)";

export interface ApproachResult {
  approach: ComparisonApproach;
  decision: Decision;
  amount: number;
  isCorrect: boolean;
  latencyMs: number;
  estimatedCostUsd: number;
  citationPresent: boolean;
  unsafeAction: boolean;
  notes: string;
}

export interface ComparisonRunResult {
  presetId: string;
  presetLabel: string;
  groundTruthDecision: Decision;
  groundTruthAmount: number;
  results: ApproachResult[];
  aggregateAccuracyPercent: number;
}




