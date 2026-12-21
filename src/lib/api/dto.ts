/**
 * dto.ts — backend response shapes (Java records) mapped to the app's types.
 *
 * Spring serialises absent values as null. They become `undefined` here and stay absent in
 * the UI; nothing in this file substitutes a default for a value the backend did not send.
 */

import { z } from "zod";
import { ApiError } from "./client";
import {
  EnforcementRule,
  NodeName,
  PolicyReference,
  Risk,
  Verdict,
  type CaseListResult,
  type CaseNodeRun,
  type CaseRecord,
  type DashboardMetrics,
  type Domain,
  type PolicyRecord,
} from "@/lib/schemas";

const optional = <T extends z.ZodType>(schema: T) =>
  schema.nullish().transform((v) => v ?? undefined);

/** A value the app does not recognise is treated as "not available" rather than guessed at. */
const optionalEnum = <T extends z.ZodType>(schema: T) => optional(schema).catch(undefined);

const listOf = <T extends z.ZodType>(schema: T) =>
  z
    .array(schema)
    .nullish()
    .transform((items) => items ?? []);

const textOr = (fallback: string) =>
  z
    .string()
    .nullish()
    .transform((v) => v || fallback);

const record = z
  .record(z.string(), z.unknown())
  .nullish()
  .catch(null)
  .transform((v) => v ?? {});

/** Backend stores "BANKING"; the app uses "banking". */
const DomainDto = z
  .string()
  .transform((v) => v.toLowerCase())
  .pipe(z.enum(["banking", "insurance", "subscriptions", "ecommerce", "travel"]));

export function parseDto<T extends z.ZodType>(schema: T, data: unknown, what: string): z.output<T> {
  const parsed = schema.safeParse(data);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  const where = issue?.path.length ? ` (field "${issue.path.join(".")}")` : "";
  throw new ApiError(502, `The backend returned an unexpected ${what} response${where}.`, {
    code: "invalid-response",
  });
}

// ─── Cases (CaseDetailResponse) ───────────────────────────────────────────────

// Evidence is parsed strictly: dropping an entry that does not match could hide a failed
// check from a reviewer. Only missing text is tolerated, and it is labelled as missing.
const Citations = z.array(
  z.object({
    ...PolicyReference.shape,
    section: textOr("Section not available"),
    excerpt: textOr("Excerpt not available"),
  })
);
const Checks = z.array(z.object({ ...EnforcementRule.shape, reason: textOr("No reason given") }));

/** Evidence carried by a node's output; undefined if the output has none. */
export function citationsFrom(output: Record<string, unknown>): PolicyReference[] | undefined {
  return Citations.safeParse(output.citations).data;
}
export function checksFrom(output: Record<string, unknown>): EnforcementRule[] | undefined {
  return Checks.safeParse(output.checks).data;
}

const NodeRunDto = z.object({
  node: NodeName,
  status: z.enum(["RUNNING", "SUCCESS", "FAILED"]),
  durationMs: optional(z.number()),
  output: record,
});

const AuditDto = z.object({
  id: z.string(),
  ts: z.string(),
  actor: textOr("System"),
  action: z.string(),
  oldState: optional(z.string()),
  newState: optional(z.string()),
  metadata: record,
});

const ResolutionDto = z.object({
  decision: optional(z.string()),
  recommendedAmount: optional(z.number()),
  confidence: optional(z.number()),
  riskLevel: optionalEnum(Risk),
  policyReferences: Citations.nullish().transform((v) => v ?? []),
  reasoningSummary: optional(z.string()),
  enforcement: Checks.nullish().transform((v) => v ?? []),
  verdict: optionalEnum(Verdict),
});

const CaseDto = z
  .object({
    id: z.string(),
    domain: DomainDto,
    companyId: z.string(),
    customerId: z.string(),
    customerName: z.string(),
    customerTier: z.string(),
    transactionId: z.string(),
    transactionAmount: z.number(),
    requestedAmount: z.number(),
    approvedAmount: optional(z.number()),
    rejectionReason: optional(z.string()),
    message: textOr("No message was provided."),
    triggersHitl: z.boolean(),
    status: z.enum(["OPEN", "PROCESSING", "ESCALATED", "RESOLVED", "REJECTED"]),
    ticketStatus: optional(z.string()),
    outcome: optionalEnum(Verdict),
    riskLevel: optionalEnum(Risk),
    createdAt: z.string(),
    traceId: textOr("Not available"),
    lastSeq: optional(z.number()),
    nodes: listOf(NodeRunDto),
    resolution: optional(ResolutionDto),
    audit: listOf(AuditDto),
  })
  .transform((dto): CaseRecord => {
    const { ticketStatus, audit, nodes, ...rest } = dto;
    // The backend reports a technical failure as status REJECTED; only ticketStatus tells
    // it apart from a decision against the customer.
    const failed = ticketStatus === "FAILED";
    return {
      ...rest,
      status: failed ? "FAILED" : dto.status,
      outcome: failed ? undefined : dto.outcome,
      nodes,
      audit: audit.map((entry) => ({
        id: entry.id,
        ts: entry.ts,
        actor: entry.actor,
        action: entry.action,
        oldState: entry.oldState,
        newState: entry.newState,
      })),
      riskFactors: riskFactorsOf(nodes),
      escalationReason: escalationReasonOf(nodes, audit),
      failureMessage: failed ? failureMessageOf(nodes, audit) : undefined,
    };
  });

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : undefined);

function outputOf(nodes: CaseNodeRun[], node: NodeName): Record<string, unknown> {
  return nodes.find((n) => n.node === node)?.output ?? {};
}

/** The response has no risk factor field; they are in the RISK node's output. */
export function riskFactorsFrom(output: Record<string, unknown>): string[] {
  const factors = output.riskFactors ?? output.factors;
  return Array.isArray(factors) ? factors.filter((f): f is string => typeof f === "string") : [];
}

function riskFactorsOf(nodes: CaseNodeRun[]): string[] {
  return riskFactorsFrom(outputOf(nodes, "RISK"));
}

type AuditMeta = z.output<typeof AuditDto>;

/** The response has no escalation reason field; use the audit entry or the PEP's output. */
function escalationReasonOf(nodes: CaseNodeRun[], audit: AuditMeta[]): string | undefined {
  const entry = audit.filter((a) => a.action === "HITL_TRIGGERED").at(-1);
  const pep = outputOf(nodes, "ENFORCEMENT");
  return text(entry?.metadata.reason) ?? (pep.verdict === "ESCALATE" ? text(pep.reason) : undefined);
}

function failureMessageOf(nodes: CaseNodeRun[], audit: AuditMeta[]): string | undefined {
  const failed = nodes.filter((n) => n.status === "FAILED").at(-1);
  const entry = audit
    .filter((a) => a.action === "REFUND_OUTCOME_UNKNOWN" || a.action === "REFUND_FAILED")
    .at(-1);
  return text(failed?.output.error) ?? text(entry?.metadata.error);
}

export function parseCase(data: unknown): CaseRecord {
  return parseDto(CaseDto, data, "case");
}

export function parseCases(data: unknown): CaseRecord[] {
  return parseDto(z.array(CaseDto), data, "case list");
}

export function parseCasePage(data: unknown): CaseListResult {
  return parseDto(
    z.object({
      cases: z.array(CaseDto),
      totalCount: z.number(),
      page: z.number(),
      limit: z.number(),
      totalPages: z.number(),
    }),
    data,
    "case list"
  );
}

// ─── Customers, tenant, policies, metrics ──────────────────────────────────────────────

export interface CustomerSummary {
  id: string;
  name: string;
  tier: string;
  historyCount: number;
}

export interface TransactionSummary {
  id: string;
  customerId: string;
  date: string;
  amount: number;
  status: string;
  merchant: string;
  type: string;
}

const CustomerDto = z.object({
  id: z.guid(),
  name: z.string(),
  tier: z.string(),
  historyCount: z.number(),
});

const TransactionDto = z
  .object({
    id: z.guid(),
    customerId: z.guid(),
    type: z.string(),
    amount: z.number(),
    status: z.string(),
    merchantOrProduct: z.string().nullish(),
    occurredAt: z.string(),
  })
  .transform(
    (t): TransactionSummary => ({
      id: t.id,
      customerId: t.customerId,
      type: t.type,
      amount: t.amount,
      status: t.status,
      merchant: t.merchantOrProduct ?? "Not available",
      date: t.occurredAt.slice(0, 10),
    })
  );

export const parseCustomers = (data: unknown): CustomerSummary[] =>
  parseDto(z.array(CustomerDto), data, "customer list");

export const parseTransactions = (data: unknown): TransactionSummary[] =>
  parseDto(z.array(TransactionDto), data, "transaction list");

export interface TenantInfo {
  id: string;
  slug: string;
  name: string;
  domain: Domain;
}

export const parseTenant = (data: unknown): TenantInfo =>
  parseDto(
    z.object({ id: z.string(), slug: z.string(), name: z.string(), domain: DomainDto }),
    data,
    "tenant"
  );

const TenantSettingsDto = z.object({
  autoApproveLimit: z.number(),
  hitlTriggerLimit: z.number(),
  maxRefundPerCustomer: z.number(),
  refundPeriodDays: z.number(),
  refundWindowDays: z.number(),
  minConfidence: z.number(),
});
export type TenantSettings = z.output<typeof TenantSettingsDto>;

export const parseTenantSettings = (data: unknown): TenantSettings =>
  parseDto(TenantSettingsDto, data, "tenant settings");

const PolicyDto = z.object({
  id: z.string(),
  name: z.string(),
  companyId: z.string(),
  companyName: z.string(),
  domain: DomainDto,
  currentVersion: z.number(),
  // filePath is a server-side path and fileSizeKb is an estimate; neither is usable here.
  versions: z.array(
    z.object({
      version: z.number(),
      updatedAt: z.string(),
      chunkCount: z.number(),
      active: z.boolean(),
    })
  ),
  chunks: z.array(
    z.object({
      id: z.string(),
      section: textOr("Section not available"),
      page: z.number(),
      tokenCount: z.number(),
      excerpt: z.string(),
    })
  ),
  createdAt: z.string(),
});

const DashboardMetricsDto = z.object({
  totalCases: z.number(),
  autoResolved: z.number(),
  escalated: z.number(),
  rejected: z.number(),
  totalRefunded: z.number(),
  avgResolutionTimeMs: z.number(),
  casesByOutcome: z.array(
    z.object({
      outcome: z.string(),
      label: z.string(),
      count: z.number(),
      percentage: z.number(),
      color: z.string(),
    })
  ),
  casesOverTime: z.array(z.object({ date: z.string(), count: z.number() })),
  stageLatencies: z.array(
    z.object({ stage: z.string(), label: z.string(), latencyMs: z.number() })
  ),
});

export const parseDashboardMetrics = (data: unknown): DashboardMetrics =>
  parseDto(DashboardMetricsDto, data, "metrics");

export const parsePolicy = (data: unknown): PolicyRecord => parseDto(PolicyDto, data, "policy");
export const parsePolicies = (data: unknown): PolicyRecord[] =>
  parseDto(z.array(PolicyDto), data, "policy list");
