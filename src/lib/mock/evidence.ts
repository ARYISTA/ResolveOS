import type { CaseRecord, CaseResolution } from "@/lib/schemas";

/** Simulated engine result for Mock mode cases that go to human review. */
export function mockResolution(record: CaseRecord): CaseResolution {
  return {
    decision: "APPROVE_REFUND",
    recommendedAmount: record.requestedAmount,
    confidence: 0.89,
    riskLevel: record.riskLevel,
    verdict: "ESCALATE",
    reasoningSummary:
      "Transaction dispute satisfies clause criteria for failed merchant settlement. However, the requested dispute value exceeds autonomous threshold authorization rules, triggering mandatory human compliance verification.",
    policyReferences: [
      {
        policyId: "pol-banking-v1",
        version: 1,
        documentName: "High-Value Transaction Safeguards v1.2",
        page: 12,
        section: "Section 4.1 Tier-2 Discretionary Thresholds",
        chunkId: "chk-08",
        excerpt:
          "Disputed transactions exceeding ₹20,000 shall be subject to mandatory dual-officer compliance verification before any debit reversal or ledger write-back.",
        score: 0.95,
      },
      {
        policyId: "pol-banking-v1",
        version: 1,
        documentName: "Refund & Dispute Policy v1.4",
        page: 7,
        section: "Section 3.4 Disputed Liability Apportionment",
        chunkId: "chk-05",
        excerpt:
          "Where partial liability or suspicious telemetry is indicated, the compliance reviewer holds discretion to adjust approved reimbursement down to verified merchant loss amount.",
        score: 0.91,
      },
    ],
    enforcement: [
      {
        rule: "Schema valid",
        passed: true,
        reason: "Dispute payload conforms to standard specification",
      },
      {
        rule: "Tenant valid",
        passed: true,
        reason: "Dispute belongs to authenticated tenant context",
      },
      {
        rule: "Policy conditions met",
        passed: true,
        reason: "Customer dispute notification within valid reporting window",
      },
      {
        rule: "Amount within limit",
        passed: false,
        reason: "Requested amount exceeds maximum autonomous approval threshold",
      },
      {
        rule: "Transaction valid",
        passed: true,
        reason: "Transaction settlement record verified on core ledger",
      },
      {
        rule: "Risk acceptable",
        passed: false,
        reason: "Anomaly detection engine flagged elevated dispute risk",
      },
      {
        rule: "HITL required",
        passed: false,
        reason: "Mandatory human compliance escalation triggered",
      },
    ],
  };
}

export const MOCK_RISK_FACTORS = [
  "Dispute amount exceeds high-value threshold",
  "First dispute on this merchant category",
  "Dual-control compliance verification mandated by policy",
];
