/**
 * caseView.ts — what the case page shows, derived only from the backend (or mock engine).
 *
 * A live snapshot is replayed through the same reducer as live events, so a reloaded page
 * and one that watched the case from the start show the same thing. A value that has not
 * been reported stays undefined.
 */

import { checksFrom, citationsFrom, riskFactorsFrom } from "@/lib/api/dto";
import { formatINR } from "@/lib/utils";
import {
  Risk,
  Verdict,
  type CaseRecord,
  type EnforcementRule,
  type NodeName,
  type PolicyReference,
  type WsEvent,
} from "@/lib/schemas";
import type { NodeStateInfo } from "@/components/pipeline/PipelineStepper";
import type { AgentRosterItem } from "@/components/pipeline/AgentRoster";
import type { AgentFeedMessage } from "@/components/pipeline/AgentFeed";
import type { StageLatency } from "@/components/case/Timeline";
import type { CaseAuditEventItem } from "@/components/case/AuditList";

const PIPELINE: Omit<NodeStateInfo, "status">[] = [
  { node: "INTAKE", displayName: "Intake Agent", layer: "ai", layerLabel: "AI Agent" },
  { node: "VALIDATION", displayName: "Validation Engine", layer: "deterministic", layerLabel: "Deterministic" },
  { node: "POLICY_RETRIEVAL", displayName: "Policy Retrieval", layer: "ai", layerLabel: "AI Agent (RAG)" },
  { node: "DECISION", displayName: "Decision Agent", layer: "ai", layerLabel: "AI Agent (LLM)" },
  { node: "RISK", displayName: "Risk Classifier", layer: "ai", layerLabel: "AI Agent" },
  { node: "ENFORCEMENT", displayName: "Policy Enforcement", layer: "deterministic", layerLabel: "Deterministic" },
  { node: "HUMAN_REVIEW", displayName: "Human Review", layer: "human", layerLabel: "Human" },
  { node: "EXECUTION", displayName: "Transaction Service", layer: "transaction", layerLabel: "Transaction" },
];

const ROSTER: Omit<AgentRosterItem, "status">[] = [
  { id: "ag-intake", name: "Intake Agent", initials: "IA", layer: "ai", nodeName: "INTAKE" },
  { id: "ag-retrieval", name: "Retrieval Agent", initials: "RA", layer: "ai", nodeName: "POLICY_RETRIEVAL" },
  { id: "ag-decision", name: "Decision Agent", initials: "DA", layer: "ai", nodeName: "DECISION" },
  { id: "ag-risk", name: "Risk Agent", initials: "KA", layer: "ai", nodeName: "RISK" },
  { id: "ag-pep", name: "Enforcement Point", initials: "PE", layer: "deterministic", nodeName: "ENFORCEMENT" },
  { id: "ag-tx", name: "Transaction Service", initials: "TS", layer: "transaction", nodeName: "EXECUTION" },
  { id: "ag-human", name: "Review Agent", initials: "HR", layer: "human", nodeName: "HUMAN_REVIEW" },
];

export interface RefundView {
  status: "processing" | "executed" | "failed";
  ref?: string;
  amount?: number;
  /** The backend's message, unchanged. */
  message?: string;
}

export interface CaseView {
  phase: "not-started" | "running" | "waiting-for-review" | "completed" | "failed";
  nodes: NodeStateInfo[];
  roster: AgentRosterItem[];
  messages: AgentFeedMessage[];
  showHumanReview: boolean;
  hitlResolved: boolean;
  verdict?: Verdict;
  decision?: string;
  recommendedAmount?: number;
  confidence?: number;
  riskLevel?: Risk;
  riskFactors: string[];
  reasoningSummary?: string;
  citations: PolicyReference[];
  checks: EnforcementRule[];
  approvedAmount?: number;
  rejectionReason?: string;
  refund?: RefundView;
  failure?: { node?: NodeName; message?: string };
  latencies: StageLatency[];
  audit: CaseAuditEventItem[];
  /** For screen readers. */
  announcement: string;
}

export function emptyCaseView(record: CaseRecord): CaseView {
  return {
    phase: "running",
    nodes: PIPELINE.map((n) => ({ ...n, status: "idle" })),
    roster: ROSTER.map((a) => ({ ...a, status: "idle" })),
    messages: [],
    showHumanReview: record.triggersHitl,
    hitlResolved: false,
    riskFactors: [],
    citations: [],
    checks: [],
    approvedAmount: record.approvedAmount,
    rejectionReason: record.rejectionReason,
    latencies: [],
    audit: [],
    announcement: "",
  };
}

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
/** The engine serialises some amounts as decimal strings. */
const num = (v: unknown) => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};

function patchNode(view: CaseView, node: NodeName, patch: Partial<NodeStateInfo>): CaseView {
  return { ...view, nodes: view.nodes.map((n) => (n.node === node ? { ...n, ...patch } : n)) };
}

function patchAgent(view: CaseView, node: NodeName, patch: Partial<AgentRosterItem>): CaseView {
  return {
    ...view,
    roster: view.roster.map((a) => (a.nodeName === node ? { ...a, ...patch } : a)),
  };
}

const displayName = (node: NodeName) =>
  PIPELINE.find((n) => n.node === node)?.displayName ?? node;

/** Values that a completed node contributes to the detail tabs. */
function nodeResults(view: CaseView, node: NodeName, output: Record<string, unknown>): Partial<CaseView> {
  switch (node) {
    case "POLICY_RETRIEVAL":
      return { citations: citationsFrom(output) ?? view.citations };
    case "DECISION":
      return {
        decision: str(output.recommendation) ?? str(output.decision) ?? view.decision,
        recommendedAmount: num(output.recommendedAmount) ?? view.recommendedAmount,
        confidence: num(output.confidence) ?? view.confidence,
        reasoningSummary: str(output.reasoningSummary) ?? view.reasoningSummary,
      };
    case "RISK":
      return {
        riskLevel: Risk.safeParse(output.riskLevel ?? output.level).data ?? view.riskLevel,
        riskFactors: riskFactorsFrom(output),
      };
    case "ENFORCEMENT":
      return {
        checks: checksFrom(output) ?? view.checks,
        verdict: Verdict.safeParse(output.verdict).data ?? view.verdict,
      };
    case "HUMAN_REVIEW":
      return { showHumanReview: true, hitlResolved: true };
    case "EXECUTION":
      return {
        refund: {
          status: "executed",
          // The engine sends "SUCCESS" in place of a missing gateway reference.
          ref: output.refundRef === "SUCCESS" ? undefined : str(output.refundRef),
          amount: num(output.amount) ?? num(output.approvedAmount) ?? view.approvedAmount,
        },
      };
    default:
      return {};
  }
}

export function reduceCaseEvent(view: CaseView, event: WsEvent, time: string): CaseView {
  switch (event.type) {
    case "NODE_STARTED": {
      const { node } = event;
      const waiting = node === "HUMAN_REVIEW" && !view.hitlResolved;
      const next = patchAgent(
        patchNode(view, node, {
          status: "running",
          errorMessage: undefined,
          resultSummary: "Processing...",
        }),
        node,
        { status: "running", lastMessage: `Started ${node}` }
      );
      return {
        ...next,
        phase: waiting ? "waiting-for-review" : "running",
        showHumanReview: view.showHumanReview || node === "HUMAN_REVIEW",
        failure: undefined,
        refund: node === "EXECUTION" ? { status: "processing" } : view.refund,
      };
    }

    case "NODE_COMPLETED": {
      const { node, durationMs, output } = event;
      const name = displayName(node);
      const summary = str(output.summary) ?? `${name} completed.`;
      const next = patchAgent(
        patchNode(view, node, {
          status: "success",
          durationMs,
          errorMessage: undefined,
          resultSummary: summary,
        }),
        node,
        { status: "completed", lastMessage: summary }
      );
      return {
        ...next,
        ...nodeResults(view, node, output),
        messages: [
          {
            id: `msg-${view.messages.length}`,
            agentName: ROSTER.find((r) => r.nodeName === node)?.name ?? name,
            message: summary,
            timestamp: time,
          },
          ...view.messages,
        ],
        latencies:
          durationMs > 0
            ? [
                ...view.latencies.filter((l) => l.node !== node),
                { node, displayName: name, durationMs },
              ]
            : view.latencies,
        announcement: `${name} completed`,
      };
    }

    case "NODE_FAILED": {
      const { node, error } = event;
      const next = patchAgent(
        patchNode(view, node, {
          status: "failed",
          errorMessage: error,
          resultSummary: `Execution failed: ${error}`,
        }),
        node,
        { status: "idle", lastMessage: "Node failed" }
      );
      return {
        ...next,
        phase: "failed",
        failure: { node, message: error },
        refund: node === "EXECUTION" ? { status: "failed", message: error } : view.refund,
        announcement: `${displayName(node)} failed: ${error}`,
      };
    }

    case "HITL_REQUIRED":
      return {
        ...patchNode(view, "HUMAN_REVIEW", {
          status: "waiting",
          resultSummary: "Paused awaiting compliance officer sign-off",
        }),
        phase: "waiting-for-review",
        showHumanReview: true,
        verdict: "ESCALATE",
        riskLevel: event.riskLevel ?? view.riskLevel,
        announcement: "Case escalated: awaiting human review decision",
      };

    case "HITL_RESOLVED": {
      const approved = event.decision === "APPROVED";
      const amount = event.modifiedAmount ?? undefined;
      const reason = event.reason ?? undefined;
      return {
        ...patchNode(view, "HUMAN_REVIEW", {
          status: approved ? "success" : "failed",
          resultSummary: approved
            ? `Human review approved${amount !== undefined ? ` (${formatINR(amount)})` : ""}`
            : `Human review rejected${reason ? `: ${reason}` : ""}`,
        }),
        phase: "running",
        showHumanReview: true,
        hitlResolved: true,
        approvedAmount: amount ?? view.approvedAmount,
        // The backend sends the reviewer's comment for approvals too.
        rejectionReason: approved ? undefined : (reason ?? view.rejectionReason),
        announcement: `Human review resolved: ${event.decision}`,
      };
    }

    case "CASE_COMPLETED": {
      const denied = event.verdict === "DENY";
      const executionIdle = view.nodes.some((n) => n.node === "EXECUTION" && n.status === "idle");
      const next =
        denied && executionIdle
          ? patchNode(view, "EXECUTION", {
              status: "skipped",
              resultSummary: "Execution skipped due to dispute rejection",
            })
          : view;
      return {
        ...next,
        phase: "completed",
        verdict: event.verdict,
        approvedAmount: event.approvedAmount ?? view.approvedAmount,
        announcement: `Case completed with verdict: ${event.verdict}`,
      };
    }

    case "AUDIT_EVENT":
      return {
        ...view,
        audit: [
          {
            id: `aud-${view.audit.length}`,
            action: event.action,
            actor: event.actor,
            timestamp: event.ts,
            oldState: event.oldState,
            newState: event.newState,
          },
          ...view.audit,
        ],
      };

    case "INGESTION_PROGRESS":
      return view;
  }
}

/** The view for a live snapshot. */
export function viewFromSnapshot(record: CaseRecord): CaseView {
  const caseId = record.id;
  const resolution = record.resolution;

  let view = emptyCaseView(record);
  for (const { node, status, durationMs = 0, output } of record.nodes ?? []) {
    view = reduceCaseEvent(view, { type: "NODE_STARTED", caseId, node, ts: "" }, "");
    if (status === "SUCCESS") {
      view = reduceCaseEvent(view, { type: "NODE_COMPLETED", caseId, node, durationMs, output }, "");
    } else if (status === "FAILED") {
      const error = str(output.error) ?? "The backend reported no reason.";
      view = reduceCaseEvent(view, { type: "NODE_FAILED", caseId, node, error }, "");
    }
  }

  const actions = new Set((record.audit ?? []).map((a) => a.action));
  const hitlResolved =
    record.status !== "ESCALATED" &&
    (view.hitlResolved || actions.has("HUMAN_APPROVED") || actions.has("HUMAN_REJECTED"));

  view = {
    ...view,
    // `resolution` is authoritative; node output covers what it does not have yet.
    decision: resolution?.decision ?? view.decision,
    recommendedAmount: resolution?.recommendedAmount ?? view.recommendedAmount,
    confidence: resolution?.confidence ?? view.confidence,
    riskLevel: record.riskLevel ?? resolution?.riskLevel ?? view.riskLevel,
    reasoningSummary: resolution?.reasoningSummary ?? view.reasoningSummary,
    citations: resolution?.policyReferences.length ? resolution.policyReferences : view.citations,
    checks: resolution?.enforcement.length ? resolution.enforcement : view.checks,
    verdict: record.outcome ?? resolution?.verdict ?? view.verdict,
    hitlResolved,
    showHumanReview: view.showHumanReview || hitlResolved,
    audit: (record.audit ?? [])
      .map((a) => ({
        id: a.id,
        action: a.action,
        actor: a.actor,
        timestamp: a.ts,
        oldState: a.oldState,
        newState: a.newState,
      }))
      .reverse(),
    announcement: "",
  };

  switch (record.status) {
    case "OPEN":
      return { ...view, phase: "not-started" };
    case "PROCESSING":
      return { ...view, phase: "running", failure: undefined };
    case "ESCALATED":
      return {
        ...patchNode(view, "HUMAN_REVIEW", {
          status: "waiting",
          resultSummary: "Paused awaiting compliance officer sign-off",
        }),
        phase: "waiting-for-review",
        showHumanReview: true,
        verdict: "ESCALATE",
      };
    case "FAILED":
      return {
        ...view,
        phase: "failed",
        // Not a decision on the claim, whatever the engine had recommended before failing.
        verdict: undefined,
        failure: {
          node: view.failure?.node,
          message: record.failureMessage ?? view.failure?.message,
        },
        // The human-approved payment is attempted in EXECUTION or while resuming HUMAN_REVIEW.
        refund:
          view.refund?.status === "executed"
            ? view.refund
            : view.refund || actions.has("REFUND_FAILED") || actions.has("REFUND_OUTCOME_UNKNOWN")
              ? { status: "failed", message: record.failureMessage }
              : undefined,
      };
    case "RESOLVED":
    case "REJECTED":
      return reduceCaseEvent(
        { ...view, phase: "completed" },
        {
          type: "CASE_COMPLETED",
          caseId,
          verdict: record.outcome ?? (record.status === "RESOLVED" ? "ALLOW" : "DENY"),
          approvedAmount: record.approvedAmount,
        },
        ""
      );
  }
}

/** Mock mode reconnect: the mock store has only the case status, not the engine's output. */
export function mergeMockSnapshot(view: CaseView, record: CaseRecord): CaseView {
  return {
    ...view,
    verdict:
      record.status === "RESOLVED" ? "ALLOW" : record.status === "REJECTED" ? "DENY" : view.verdict,
    phase: record.status === "ESCALATED" ? "waiting-for-review" : view.phase,
    showHumanReview: view.showHumanReview || record.status === "ESCALATED",
    approvedAmount: record.approvedAmount ?? view.approvedAmount,
    rejectionReason: record.rejectionReason ?? view.rejectionReason,
  };
}
