"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  Scale,
  Paperclip,
  Lock,
} from "lucide-react";
import { getCase, resolveHumanReview } from "@/lib/api/cases";
import { ApiError, errorMessage } from "@/lib/api/client";
import { viewFromSnapshot } from "@/lib/caseView";
import { formatINR } from "@/lib/utils";
import { useApp } from "@/state/AppContext";
import { getAllDomains } from "@/lib/domains";
import {
  CaseRecord,
  ReviewApproveModifiedSchema,
  ReviewApproveModifiedInput,
  ReviewRejectSchema,
  ReviewRejectInput,
} from "@/lib/schemas";
import { CitationCard } from "@/components/case/CitationCard";
import { EnforcementChecklist } from "@/components/case/EnforcementChecklist";
import { RiskChip } from "@/components/case/RiskChip";
import { InlineAlert } from "@/components/shell/InlineAlert";
import { ConfirmationDialog } from "@/components/review/ConfirmationDialog";

export default function ReviewDetailPage() {
  const params = useParams();
  const router = useRouter();
  const caseId = (params?.id as string) || "";
  const { showToast, state } = useApp();
  const isLive = state.mode === "live";

  const [caseRecord, setCaseRecord] = useState<CaseRecord | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Active action mode
  const [actionMode, setActionMode] = useState<"none" | "modify" | "reject">("none");

  // Confirmation dialog state
  const [dialogConfig, setDialogConfig] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    confirmLabel: string;
    confirmVariant: "primary" | "danger";
    actionType: "approve" | "modify" | "reject";
    payload: { amount?: number; reason?: string };
  }>({
    isOpen: false,
    title: "",
    description: "",
    confirmLabel: "",
    confirmVariant: "primary",
    actionType: "approve",
    payload: {},
  });

  // Action button trigger refs for focus restoration
  const approveBtnRef = useRef<HTMLButtonElement>(null);
  const modifyBtnRef = useRef<HTMLButtonElement>(null);
  const rejectBtnRef = useRef<HTMLButtonElement>(null);

  // State is only updated in promise callbacks, so this can run from an effect
  // (react-hooks/set-state-in-effect).
  const load = useCallback(
    () =>
      getCase(caseId)
        .then((data) => {
          setCaseRecord(data);
          setLoadError(data ? null : new ApiError(404, "Escalated case not found."));
        })
        .catch((err: unknown) => setLoadError(err))
        .finally(() => setIsLoading(false)),
    [caseId]
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Domain & policy limits
  const allDomains = getAllDomains();
  const domainConfig = allDomains.find((d) => d.id === caseRecord?.domain);
  const activeCompany =
    domainConfig?.companies.find((c) => c.id === caseRecord?.companyId) ||
    domainConfig?.companies[0];

  const transactionAmount = caseRecord?.transactionAmount ?? 0;
  // The policy limits here are the mock company's. In Live mode the backend enforces its own.
  const policyMax = isLive ? undefined : activeCompany?.hitlThreshold;

  // React Hook Form for Modified Amount
  const {
    register: registerModify,
    handleSubmit: handleSubmitModify,
    formState: { errors: errorsModify },
    setError: setErrorModify,
  } = useForm<ReviewApproveModifiedInput>({
    resolver: zodResolver(ReviewApproveModifiedSchema),
    // The case arrives after the first render.
    values: caseRecord
      ? { modifiedAmount: caseRecord.hitlModifiedAmount ?? caseRecord.requestedAmount }
      : undefined,
  });

  // React Hook Form for Reject
  const {
    register: registerReject,
    handleSubmit: handleSubmitReject,
    formState: { errors: errorsReject },
  } = useForm<ReviewRejectInput>({
    resolver: zodResolver(ReviewRejectSchema),
    defaultValues: {
      comment: "",
    },
  });

  const isDecided = caseRecord?.status === "RESOLVED" || caseRecord?.status === "REJECTED";
  const canReview = caseRecord?.status === "ESCALATED";

  // 1. Trigger Full Approval Confirmation
  const handleOpenApproveDialog = () => {
    if (!caseRecord) return;
    setDialogConfig({
      isOpen: true,
      title: "Confirm dispute approval",
      description: `Confirm full refund approval of ${formatINR(
        caseRecord.requestedAmount
      )} for case ${caseRecord.id}? The refund is then sent for payment.`,
      confirmLabel: "Confirm full approval",
      confirmVariant: "primary",
      actionType: "approve",
      // Named explicitly, so that the amount confirmed here is the amount approved.
      payload: { amount: caseRecord.requestedAmount },
    });
  };

  // 2. Trigger Modified Amount Approval Confirmation
  const onValidModify = (data: ReviewApproveModifiedInput) => {
    if (!caseRecord) return;

    // Additional policy & transaction limit checks
    if (data.modifiedAmount > transactionAmount) {
      setErrorModify("modifiedAmount", {
        message: `Amount cannot exceed transaction value of ${formatINR(
          transactionAmount
        )}`,
      });
      return;
    }

    if (policyMax !== undefined && data.modifiedAmount > policyMax) {
      setErrorModify("modifiedAmount", {
        message: `Amount cannot exceed policy limit of ${formatINR(policyMax)}`,
      });
      return;
    }

    setDialogConfig({
      isOpen: true,
      title: "Confirm adjusted approval",
      description: `Confirm adjusted refund approval of ${formatINR(
        data.modifiedAmount
      )} for case ${caseRecord.id}? The adjusted refund is then sent for payment.`,
      confirmLabel: "Confirm adjusted approval",
      confirmVariant: "primary",
      actionType: "modify",
      payload: { amount: data.modifiedAmount },
    });
  };

  // 3. Trigger Rejection Confirmation
  const onValidReject = (data: ReviewRejectInput) => {
    if (!caseRecord) return;

    setDialogConfig({
      isOpen: true,
      title: "Confirm dispute rejection",
      description: `Confirm dispute rejection for case ${caseRecord.id}? This will permanently deny the refund claim with reason: "${data.comment}".`,
      confirmLabel: "Confirm rejection",
      confirmVariant: "danger",
      actionType: "reject",
      payload: { reason: data.comment },
    });
  };

  // Execute confirmed decision
  const handleConfirmDecision = async () => {
    if (!caseRecord) return;

    const { amount, reason } = dialogConfig.payload;
    setIsSubmitting(true);
    setActionError(null);
    try {
      if (dialogConfig.actionType === "approve") {
        await resolveHumanReview(caseRecord.id, "APPROVED", { amount });
        showToast({
          title: "Case approved",
          message: `Dispute ${caseRecord.id} has been approved for ${formatINR(amount ?? 0)}.`,
          type: "success",
        });
      } else if (dialogConfig.actionType === "modify") {
        await resolveHumanReview(caseRecord.id, "APPROVED", { amount });
        showToast({
          title: "Adjusted refund approved",
          message: `Dispute ${caseRecord.id} approved for ${formatINR(amount ?? 0)}.`,
          type: "success",
        });
      } else if (dialogConfig.actionType === "reject") {
        await resolveHumanReview(caseRecord.id, "REJECTED", { reason });
        showToast({
          title: "Case rejected",
          message: `Dispute ${caseRecord.id} has been rejected by compliance review.`,
          type: "warning",
        });
      }

      setDialogConfig((prev) => ({ ...prev, isOpen: false }));
      // Return to review queue
      router.push("/reviews");
    } catch (err: unknown) {
      const message = errorMessage(err, "The decision could not be submitted.");
      setDialogConfig((prev) => ({ ...prev, isOpen: false }));
      if (err instanceof ApiError && err.status === 409) {
        // Someone else decided it, or it moved on. Show what it is now.
        setActionMode("none");
        setActionError(`This case was already decided. ${message} Your decision was not recorded.`);
        await load();
      } else {
        setActionError(message);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // ─── Loading State ─────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <div style={{ maxWidth: 1200, margin: "0 auto", padding: 24 }}>
        <div
          style={{
            height: 48,
            background: "var(--surface)",
            borderRadius: 12,
            border: "1px solid var(--border)",
            marginBottom: 24,
          }}
        />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                style={{
                  height: 120,
                  background: "var(--surface)",
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                }}
              />
            ))}
          </div>
          <div className="lg:col-span-7" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div
              style={{
                height: 240,
                background: "var(--surface)",
                borderRadius: 12,
                border: "1px solid var(--border)",
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  // ─── Error State ───────────────────────────────────────────────────────────

  if (!caseRecord) {
    const notFound = loadError instanceof ApiError && loadError.status === 404;
    return (
      <div
        style={{
          maxWidth: 600,
          margin: "40px auto",
          padding: 32,
          background: "var(--danger-soft)",
          border: "1px solid var(--border)",
          borderRadius: 12,
          textAlign: "center",
          color: "var(--danger)",
        }}
      >
        <ShieldAlert size={32} style={{ margin: "0 auto 12px auto" }} />
        <h2 style={{ fontSize: 20, margin: "0 0 8px 0" }}>
          {notFound ? "Escalation not found" : "Could not load this escalation"}
        </h2>
        <p style={{ fontSize: 14, margin: "0 0 20px 0" }}>
          {errorMessage(loadError, "Unable to load the escalated case.")}
        </p>
        {!notFound && (
          <button
            type="button"
            onClick={() => {
              setIsLoading(true);
              void load();
            }}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 16px",
              marginRight: 8,
              background: "var(--surface)",
              color: "var(--text)",
              borderRadius: 8,
              border: "1px solid var(--border)",
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer",
            }}
          >
            <RefreshCw size={14} />
            <span>Retry</span>
          </button>
        )}
        <Link
          href="/reviews"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "8px 16px",
            background: "var(--surface)",
            color: "var(--text)",
            borderRadius: 8,
            border: "1px solid var(--border)",
            textDecoration: "none",
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          <ArrowLeft size={14} />
          <span>Back to review queue</span>
        </Link>
      </div>
    );
  }

  // Only what the case itself reports: a reviewer must never approve on placeholder evidence.
  const evidence = viewFromSnapshot(caseRecord);
  const riskFactors = caseRecord.riskFactors ?? evidence.riskFactors;

  return (
    <div
      style={{
        maxWidth: 1200,
        margin: "0 auto",
        display: "flex",
        flexDirection: "column",
        gap: 20,
        paddingBottom: 48,
      }}
    >
      {/* ─── Breadcrumb & Header ─────────────────────────────────────────────── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 12,
          paddingBottom: 16,
          borderBottom: "1px solid var(--border)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <Link
            href="/reviews"
            aria-label="Back to review queue"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 32,
              height: 32,
              borderRadius: 8,
              border: "1px solid var(--border)",
              background: "var(--surface)",
              color: "var(--text-muted)",
              textDecoration: "none",
            }}
          >
            <ArrowLeft size={16} strokeWidth={1.5} />
          </Link>

          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: 16,
                  fontWeight: 600,
                  color: "var(--text)",
                }}
              >
                {caseRecord.id}
              </span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: "var(--warning-soft)",
                  color: "var(--warning)",
                }}
              >
                COMPLIANCE REVIEW
              </span>
            </div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
              Customer: <strong>{caseRecord.customerName}</strong> ({caseRecord.customerTier}) ·{" "}
              Domain: <span style={{ textTransform: "capitalize" }}>{caseRecord.domain}</span>
            </div>
          </div>
        </div>

        {/* View in Pipeline Link */}
        <Link
          href={`/cases/${caseRecord.id}`}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 13,
            fontWeight: 500,
            color: "var(--accent)",
            textDecoration: "none",
          }}
        >
          <span>View live pipeline execution</span>
          <ArrowLeft size={13} style={{ transform: "rotate(180deg)" }} />
        </Link>
      </div>

      {/* ─── Already Resolved Alert Notice ────────────────────────────────────── */}
      {loadError !== null && (
        <InlineAlert>
          This case may be out of date. {errorMessage(loadError, "It could not be reloaded.")}
        </InlineAlert>
      )}

      {!canReview && (
        <div
          role="status"
          style={{
            border: "1px solid var(--border-strong)",
            borderRadius: 12,
            padding: 16,
            background: "var(--surface-2)",
            display: "flex",
            alignItems: "center",
            gap: 12,
          }}
        >
          <Lock size={18} color="var(--text-muted)" />
          <div>
            <h4 style={{ fontSize: 14, fontWeight: 600, margin: 0, color: "var(--text)" }}>
              {isDecided ? "Case already adjudicated" : "Case not awaiting review"}
            </h4>
            <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "2px 0 0 0" }}>
              {isDecided
                ? "This case has already been resolved with status:"
                : "This case currently has the status:"}{" "}
              <strong>{caseRecord.status}</strong>. Review actions are disabled.
            </p>
          </div>
        </div>
      )}

      {/* ─── Two-Column Layout: Left (Case & Txn) | Right (AI & Evidence) ─────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column (5 Cols): Customer Message, Transaction Details, Requested Amount */}
        <div className="lg:col-span-5" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Dispute Message Card */}
          <div
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 20,
              background: "var(--surface)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-faint)" }}>
                CUSTOMER COMPLAINT (PLAIN TEXT)
              </span>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                Requested: <strong style={{ color: "var(--text)" }}>{formatINR(caseRecord.requestedAmount)}</strong>
              </span>
            </div>

            <div
              style={{
                background: "var(--surface-2)",
                padding: "14px 16px",
                borderRadius: 8,
                fontSize: 14,
                lineHeight: "22px",
                color: "var(--text)",
                border: "1px solid var(--border)",
                whiteSpace: "pre-wrap",
              }}
            >
              {caseRecord.message}
            </div>

            {/* Attachment Chip if present */}
            {caseRecord.attachmentName && (
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  alignSelf: "flex-start",
                  padding: "4px 10px",
                  borderRadius: 6,
                  background: "var(--surface-2)",
                  fontSize: 12,
                  color: "var(--text)",
                  border: "1px solid var(--border)",
                }}
              >
                <Paperclip size={12} color="var(--accent)" />
                <span>{caseRecord.attachmentName}</span>
              </div>
            )}
          </div>

          {/* Disputed Transaction Card */}
          <div
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 20,
              background: "var(--surface)",
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-faint)" }}>
              ORIGINAL TRANSACTION RECORD
            </span>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 12,
                fontSize: 13,
              }}
            >
              <div>
                <span style={{ fontSize: 11, color: "var(--text-faint)", display: "block" }}>
                  TRANSACTION ID
                </span>
                <span style={{ fontFamily: "var(--font-mono)", color: "var(--accent)", fontWeight: 500 }}>
                  {caseRecord.transactionId}
                </span>
              </div>

              <div>
                <span style={{ fontSize: 11, color: "var(--text-faint)", display: "block" }}>
                  SETTLED AMOUNT
                </span>
                <span style={{ fontWeight: 600, color: "var(--text)", fontVariantNumeric: "tabular-nums" }}>
                  {formatINR(caseRecord.transactionAmount)}
                </span>
              </div>

              <div>
                <span style={{ fontSize: 11, color: "var(--text-faint)", display: "block" }}>
                  CUSTOMER
                </span>
                <span style={{ color: "var(--text)" }}>
                  {caseRecord.customerName}
                </span>
              </div>

              <div>
                <span style={{ fontSize: 11, color: "var(--text-faint)", display: "block" }}>
                  CUSTOMER TIER
                </span>
                <span style={{ color: "var(--text)" }}>
                  {caseRecord.customerTier}
                </span>
              </div>
            </div>
          </div>

          {/* ─── Review Adjudication Actions ─────────────────────────────────── */}
          <div
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 20,
              background: "var(--surface)",
              display: "flex",
              flexDirection: "column",
              gap: 16,
            }}
          >
            <div>
              <h3 style={{ fontSize: 15, fontWeight: 600, color: "var(--text)", margin: 0 }}>
                Reviewer Adjudication
              </h3>
              <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "4px 0 0 0" }}>
                Select an approval or rejection outcome to submit human determination.
              </p>
            </div>

            {actionError && <InlineAlert>{actionError}</InlineAlert>}

            {/* Action Buttons Row */}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {/* 1. Full Approve Button */}
                <button
                  ref={approveBtnRef}
                  type="button"
                  disabled={!canReview || isSubmitting}
                  onClick={handleOpenApproveDialog}
                  style={{
                    // Grows with its text, so that the amount is never cut off.
                    flex: "1 0 auto",
                    maxWidth: "100%",
                    minHeight: 38,
                    padding: "8px 16px",
                    borderRadius: 8,
                    background: "var(--accent)",
                    color: "var(--on-accent)",
                    fontSize: 13,
                    fontWeight: 500,
                    border: "none",
                    cursor: !canReview || isSubmitting ? "not-allowed" : "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                  }}
                >
                  <CheckCircle2 size={15} />
                  <span>Approve full {formatINR(caseRecord.requestedAmount)}</span>
                </button>

                {/* 2. Toggle Modified Amount */}
                <button
                  ref={modifyBtnRef}
                  type="button"
                  aria-expanded={actionMode === "modify"}
                  disabled={!canReview || isSubmitting}
                  onClick={() => setActionMode(actionMode === "modify" ? "none" : "modify")}
                  style={{
                    height: 38,
                    padding: "0 14px",
                    borderRadius: 8,
                    background: actionMode === "modify" ? "var(--accent-soft)" : "var(--surface-2)",
                    color: "var(--text)",
                    fontSize: 13,
                    fontWeight: 500,
                    border: "1px solid var(--border)",
                    cursor: !canReview || isSubmitting ? "not-allowed" : "pointer",
                  }}
                >
                  {actionMode === "modify" ? "Cancel" : "Approve modified..."}
                </button>

                {/* 3. Toggle Reject */}
                <button
                  ref={rejectBtnRef}
                  type="button"
                  aria-expanded={actionMode === "reject"}
                  disabled={!canReview || isSubmitting}
                  onClick={() => setActionMode(actionMode === "reject" ? "none" : "reject")}
                  style={{
                    height: 38,
                    padding: "0 14px",
                    borderRadius: 8,
                    background: actionMode === "reject" ? "var(--danger-soft)" : "var(--surface-2)",
                    color: "var(--danger)",
                    fontSize: 13,
                    fontWeight: 500,
                    border: "1px solid var(--border)",
                    cursor: !canReview || isSubmitting ? "not-allowed" : "pointer",
                  }}
                >
                  {actionMode === "reject" ? "Cancel" : "Reject..."}
                </button>
              </div>

              {/* Form: Approve with modified amount */}
              {actionMode === "modify" && canReview && (
                <form
                  onSubmit={handleSubmitModify(onValidModify)}
                  style={{
                    marginTop: 8,
                    padding: 16,
                    borderRadius: 8,
                    background: "var(--surface-2)",
                    border: "1px solid var(--border)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                  }}
                >
                  <div>
                    <label
                      htmlFor="modifiedAmount"
                      style={{ fontSize: 12, fontWeight: 500, color: "var(--text)" }}
                    >
                      Approved modified amount (INR):
                    </label>
                    <div style={{ marginTop: 4 }}>
                      <input
                        id="modifiedAmount"
                        type="number"
                        step={isLive ? "0.01" : "100"}
                        aria-invalid={!!errorsModify.modifiedAmount}
                        aria-describedby="modifiedAmount-limits"
                        {...registerModify("modifiedAmount", { valueAsNumber: true })}
                        style={{
                          width: "100%",
                          height: 36,
                          padding: "0 10px",
                          borderRadius: 6,
                          border: errorsModify.modifiedAmount
                            ? "1px solid var(--danger)"
                            : "1px solid var(--border-strong)",
                          background: "var(--surface)",
                          color: "var(--text)",
                          fontSize: 14,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      />
                    </div>

                    <div
                      id="modifiedAmount-limits"
                      style={{ fontSize: 11, color: "var(--text-faint)", marginTop: 4 }}
                    >
                      Limit constraints: Max transaction {formatINR(transactionAmount)}
                      {policyMax !== undefined && <> · Policy max {formatINR(policyMax)}</>}
                    </div>

                    {errorsModify.modifiedAmount && (
                      <p role="alert" style={{ fontSize: 12, color: "var(--danger)", margin: "4px 0 0 0" }}>
                        {errorsModify.modifiedAmount.message}
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    style={{
                      height: 34,
                      padding: "0 16px",
                      borderRadius: 6,
                      background: "var(--accent)",
                      color: "var(--on-accent)",
                      fontSize: 13,
                      fontWeight: 500,
                      border: "none",
                      cursor: "pointer",
                      alignSelf: "flex-end",
                    }}
                  >
                    Confirm modified approval
                  </button>
                </form>
              )}

              {/* Form: Reject with required comment */}
              {actionMode === "reject" && canReview && (
                <form
                  onSubmit={handleSubmitReject(onValidReject)}
                  style={{
                    marginTop: 8,
                    padding: 16,
                    borderRadius: 8,
                    background: "var(--danger-soft)",
                    border: "1px solid var(--danger)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 12,
                  }}
                >
                  <div>
                    <label
                      htmlFor="reject-comment"
                      style={{ fontSize: 12, fontWeight: 600, color: "var(--danger)" }}
                    >
                      Mandatory rejection comment (min 10 characters):
                    </label>
                    <div style={{ marginTop: 4 }}>
                      <textarea
                        id="reject-comment"
                        rows={3}
                        aria-invalid={!!errorsReject.comment}
                        placeholder="Detail the policy clause violation or evidence causing rejection..."
                        {...registerReject("comment")}
                        style={{
                          width: "100%",
                          padding: "8px 10px",
                          borderRadius: 6,
                          border: errorsReject.comment
                            ? "1px solid var(--danger)"
                            : "1px solid var(--border-strong)",
                          background: "var(--surface)",
                          color: "var(--text)",
                          fontSize: 13,
                          lineHeight: "20px",
                        }}
                      />
                    </div>

                    {errorsReject.comment && (
                      <p role="alert" style={{ fontSize: 12, color: "var(--danger)", margin: "4px 0 0 0" }}>
                        {errorsReject.comment.message}
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    style={{
                      height: 34,
                      padding: "0 16px",
                      borderRadius: 6,
                      background: "var(--danger)",
                      color: "#ffffff",
                      fontSize: 13,
                      fontWeight: 500,
                      border: "none",
                      cursor: "pointer",
                      alignSelf: "flex-end",
                    }}
                  >
                    Confirm dispute rejection
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>

        {/* Right Column (7 Cols): AI Recommendation, Policy Citations, Enforcement, Risk Factors */}
        <div className="lg:col-span-7" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {/* AI Recommendation Card */}
          <div
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 20,
              background: "var(--surface)",
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Scale size={16} strokeWidth={1.5} color="var(--accent)" />
                <h4 style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", margin: 0 }}>
                  AI Recommendation & Confidence
                </h4>
              </div>

              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: "var(--surface-2)",
                  color:
                    evidence.verdict === "ESCALATE"
                      ? "var(--warning)"
                      : evidence.verdict === "DENY"
                      ? "var(--danger)"
                      : evidence.verdict === "ALLOW"
                      ? "var(--success)"
                      : "var(--text-muted)",
                }}
              >
                VERDICT: {evidence.verdict ?? "Not available"}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-4" style={{ paddingTop: 4 }}>
              <div>
                <span style={{ fontSize: 11, color: "var(--text-faint)", fontWeight: 500 }}>
                  PROPOSED ACTION
                </span>
                <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", marginTop: 4 }}>
                  {evidence.decision?.replaceAll("_", " ") ?? "Not available"}
                </div>
              </div>

              <div>
                <span style={{ fontSize: 11, color: "var(--text-faint)", fontWeight: 500 }}>
                  RECOMMENDED AMOUNT
                </span>
                <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", marginTop: 4, fontVariantNumeric: "tabular-nums" }}>
                  {evidence.recommendedAmount === undefined
                    ? "Not available"
                    : formatINR(evidence.recommendedAmount)}
                </div>
              </div>

              <div>
                <span style={{ fontSize: 11, color: "var(--text-faint)", fontWeight: 500 }}>
                  AI CONFIDENCE
                </span>
                <div style={{ fontSize: 14, fontWeight: 600, color: "var(--accent)", marginTop: 4, fontFamily: "var(--font-mono)" }}>
                  {evidence.confidence === undefined
                    ? "Not available"
                    : `${Math.round(evidence.confidence * 100)}%`}
                </div>
              </div>
            </div>

            <div style={{ paddingTop: 10, borderTop: "1px solid var(--border)" }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: "var(--text-faint)", display: "block", marginBottom: 4 }}>
                REASONING SUMMARY (PLAIN TEXT)
              </span>
              <p style={{ fontSize: 13, lineHeight: "22px", color: "var(--text)", margin: 0 }}>
                {evidence.reasoningSummary ?? "Not available"}
              </p>
              {caseRecord.escalationReason && (
                <p style={{ fontSize: 13, lineHeight: "22px", color: "var(--text)", margin: "10px 0 0 0" }}>
                  <strong>Escalation reason:</strong> {caseRecord.escalationReason}
                </p>
              )}
            </div>
          </div>

          {/* Risk Factors Card */}
          <div
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 18,
              background: "var(--surface)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text)" }}>
                Anomaly Risk Assessment
              </span>
              <RiskChip risk={evidence.riskLevel} size="sm" />
            </div>

            {riskFactors.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: "var(--text-muted)" }}>
                No risk factors were reported for this case.
              </p>
            ) : (
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: "var(--text-muted)", lineHeight: "20px" }}>
                {riskFactors.map((factor) => (
                  <li key={factor}>{factor}</li>
                ))}
              </ul>
            )}
          </div>

          {/* Policy Enforcement Results (reusing EnforcementChecklist) */}
          <EnforcementChecklist checks={evidence.checks} verdict={evidence.verdict} />

          {/* Policy Citations (reusing CitationCard) */}
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h4 style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", margin: 0 }}>
              Policy Evidence & Regulatory Citations
            </h4>
            {evidence.citations.length === 0 ? (
              <p
                style={{
                  margin: 0,
                  padding: "24px 18px",
                  textAlign: "center",
                  fontSize: 13,
                  color: "var(--text-muted)",
                  border: "1px solid var(--border)",
                  borderRadius: 12,
                  background: "var(--surface)",
                }}
              >
                No evidence: this case has no policy citations.
              </p>
            ) : (
              evidence.citations.map((cit, idx) => (
                <CitationCard key={`${cit.chunkId}-${idx}`} citation={cit} />
              ))
            )}
          </div>
        </div>
      </div>

      {/* ─── Confirmation Dialog ──────────────────────────────────────────────── */}
      <ConfirmationDialog
        isOpen={dialogConfig.isOpen}
        title={dialogConfig.title}
        description={dialogConfig.description}
        confirmLabel={dialogConfig.confirmLabel}
        confirmVariant={dialogConfig.confirmVariant}
        isSubmitting={isSubmitting}
        onConfirm={handleConfirmDecision}
        onClose={() => setDialogConfig((prev) => ({ ...prev, isOpen: false }))}
        triggerRef={
          dialogConfig.actionType === "approve"
            ? approveBtnRef
            : dialogConfig.actionType === "modify"
            ? modifyBtnRef
            : rejectBtnRef
        }
      />
    </div>
  );
}
