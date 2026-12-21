"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Clock,
  ShieldAlert,
  FileText,
  CheckCircle2,
  AlertOctagon,
  AlertTriangle,
  History,
  Activity,
  Layers,
  Play,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import {
  getCase,
  resolveHumanReview,
  retryCase,
  startCase,
} from "@/lib/api/cases";
import { ApiError, errorMessage } from "@/lib/api/client";
import {
  subscribeToCase,
  simulateWsDrop,
  type CaseSubscriptionHandle,
  type WsConnectionStatus,
} from "@/lib/api/ws";
import {
  emptyCaseView,
  mergeMockSnapshot,
  reduceCaseEvent,
  viewFromSnapshot,
  type CaseView,
} from "@/lib/caseView";
import { useApp } from "@/state/AppContext";
import { formatINR, formatLatency } from "@/lib/utils";
import type { CaseRecord, NodeName } from "@/lib/schemas";

import { PipelineStepper } from "@/components/pipeline/PipelineStepper";
import { AgentRoster } from "@/components/pipeline/AgentRoster";
import { AgentFeed } from "@/components/pipeline/AgentFeed";
import { DecisionPanel } from "@/components/case/DecisionPanel";
import { RefundStatus } from "@/components/case/RefundStatus";
import { CitationCard } from "@/components/case/CitationCard";
import { EnforcementChecklist } from "@/components/case/EnforcementChecklist";
import { Timeline } from "@/components/case/Timeline";
import { AuditList } from "@/components/case/AuditList";
import { InlineAlert } from "@/components/shell/InlineAlert";

/** Live mode: nothing more happens to these cases unless someone retries a FAILED one. */
const FINISHED: CaseRecord["status"][] = ["RESOLVED", "REJECTED", "FAILED"];

interface Loaded {
  record: CaseRecord;
  view: CaseView;
}

const clock = () =>
  new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour12: false });

export default function CaseDetailsPage() {
  const params = useParams();
  const caseId = (params?.id as string) || "";

  const isLive = useApp().state.mode === "live";

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);

  const [selectedNode, setSelectedNode] = useState<NodeName | null>("DECISION");
  const [actionError, setActionError] = useState<string | null>(null);
  const [isActing, setIsActing] = useState(false);

  // Connection & recovery state
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("connecting");
  const [snapshotError, setSnapshotError] = useState<unknown>(null);
  /** Set by a retry: follow the case although its last known status is final. */
  const [followRetry, setFollowRetry] = useState(false);
  const [connectionKey, setConnectionKey] = useState(0);
  const subscription = useRef<CaseSubscriptionHandle | null>(null);

  // Active detail tab
  const [activeTab, setActiveTab] = useState<
    "decision" | "citations" | "enforcement" | "timeline" | "audit"
  >("decision");

  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const applySnapshot = useCallback(
    (record: CaseRecord) =>
      setLoaded((prev) => ({
        record,
        view: isLive
          ? viewFromSnapshot(record)
          : prev
            ? mergeMockSnapshot(prev.view, record)
            : emptyCaseView(record),
      })),
    [isLive]
  );

  // State is only updated in promise callbacks, so this can run from an effect
  // (react-hooks/set-state-in-effect).
  const load = useCallback(
    () =>
      getCase(caseId)
        .then((record) => {
          setLoadError(null);
          if (record) applySnapshot(record);
          else setLoadError(new ApiError(404, "Case not found."));
        })
        .catch((err: unknown) => setLoadError(err))
        .finally(() => setIsLoading(false)),
    [caseId, applySnapshot]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const retryLoad = () => {
    setIsLoading(true);
    void load();
  };

  // Subscribe to case events. Depends on primitives, not the record: every connection
  // reloads the snapshot into a new object, which would otherwise reopen the socket in a loop.
  const recordId = loaded?.record.id;
  const isFinished = loaded ? FINISHED.includes(loaded.record.status) : false;
  const shouldFollow = recordId !== undefined && (!isLive || !isFinished || followRetry);

  useEffect(() => {
    if (!shouldFollow) return;
    const handle = subscribeToCase(caseId, {
      onEvent: (event) =>
        setLoaded((prev) => prev && { ...prev, view: reduceCaseEvent(prev.view, event, clock()) }),
      onSnapshot: applySnapshot,
      onSnapshotError: setSnapshotError,
      onStatusChange: setWsStatus,
    });
    subscription.current = handle;
    return () => {
      subscription.current = null;
      handle.close();
    };
  }, [shouldFollow, caseId, applySnapshot, connectionKey]);

  const phase = loaded?.view.phase;

  // Mock mode: simulated run timer. Live mode shows the latencies the backend measured.
  useEffect(() => {
    if (isLive || phase !== "running") return;
    const timer = setInterval(() => setElapsedSeconds((prev) => prev + 1), 1000);
    return () => clearInterval(timer);
  }, [isLive, phase]);

  /** Reloads the case, in order with live events when there is a connection. */
  const refresh = () => {
    if (!isLive) return;
    if (subscription.current) subscription.current.refresh();
    else void load();
  };

  const act = async (action: () => Promise<unknown>, fallback: string): Promise<boolean> => {
    setIsActing(true);
    setActionError(null);
    try {
      await action();
      refresh();
      return true;
    } catch (err) {
      const conflict = err instanceof ApiError && err.status === 409;
      setActionError(
        conflict
          ? `${errorMessage(err, fallback)} The latest state of the case is shown.`
          : errorMessage(err, fallback)
      );
      if (conflict) refresh();
      return false;
    } finally {
      setIsActing(false);
    }
  };

  const handleApproveReview = (amount?: number) => {
    // Live mode: always name the amount, so that what the button said is what is approved.
    const approved = amount ?? (isLive ? loaded?.record.requestedAmount : undefined);
    void act(
      () => resolveHumanReview(caseId, "APPROVED", { amount: approved }),
      "The approval could not be submitted."
    );
  };

  const handleRejectReview = (reason: string) => {
    void act(
      () => resolveHumanReview(caseId, "REJECTED", { reason }),
      "The rejection could not be submitted."
    );
  };

  const handleStart = () => {
    void act(() => startCase(caseId), "The case could not be started.");
  };

  const handleRetryNode = async (node: NodeName) => {
    if (await act(() => retryCase(caseId, node), "The case could not be retried.")) {
      setFollowRetry(true);
    }
  };

  // Node selection handler
  const handleSelectNode = (node: NodeName) => {
    setSelectedNode(node);
    if (node === "POLICY_RETRIEVAL") {
      setActiveTab("citations");
    } else if (node === "ENFORCEMENT") {
      setActiveTab("enforcement");
    } else if (node === "EXECUTION") {
      setActiveTab("timeline");
    } else {
      setActiveTab("decision");
    }
  };

  // ─── Loading State ─────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <div style={{ maxWidth: 1200, margin: "0 auto", padding: 24 }}>
        <div
          style={{
            height: 60,
            background: "var(--surface)",
            borderRadius: 12,
            border: "1px solid var(--border)",
            marginBottom: 24,
          }}
        />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div
            className="lg:col-span-5"
            style={{ display: "flex", flexDirection: "column", gap: 16 }}
          >
            {[1, 2, 3, 4, 5].map((i) => (
              <div
                key={i}
                style={{
                  height: 64,
                  background: "var(--surface)",
                  borderRadius: 12,
                  border: "1px solid var(--border)",
                }}
              />
            ))}
          </div>
          <div className="lg:col-span-7">
            <div
              style={{
                height: 380,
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

  if (!loaded) {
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
          {notFound ? "Case not found" : "Could not load this case"}
        </h2>
        <p style={{ fontSize: 14, margin: "0 0 20px 0" }}>
          {errorMessage(loadError, "Unknown error occurred")}
        </p>
        {!notFound && (
          <button
            type="button"
            onClick={retryLoad}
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
          href="/customer"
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
          <span>Back to customer simulator</span>
        </Link>
      </div>
    );
  }

  const { record: caseRecord, view } = loaded;
  const isWaiting = view.phase === "waiting-for-review";
  const totalLatencyMs = view.latencies.reduce((acc, l) => acc + l.durationMs, 0);
  const isDisconnected = shouldFollow && wsStatus === "disconnected";
  // After the first load, load() is only used without a connection; its errors go here too.
  const staleReason = snapshotError ?? loadError;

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
      {/* ─── Reconnecting Alert Banner (Shown when WS connection drops) ────────── */}
      {shouldFollow && wsStatus === "reconnecting" && (
        <div
          role="status"
          style={{
            background: "var(--warning-soft)",
            border: "1px solid var(--warning)",
            borderRadius: 8,
            padding: "10px 16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            color: "var(--warning)",
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <RefreshCw size={15} className="animate-spin" />
            <span>
              Connection lost. Reconnecting to live pipeline stream with
              backoff…
            </span>
          </div>
          <span
            style={{
              fontSize: 11,
              fontFamily: "var(--font-mono)",
              background: "var(--surface)",
              padding: "2px 8px",
              borderRadius: 4,
            }}
          >
            Auto-reconnecting
          </span>
        </div>
      )}

      {/* Live updates stopped, or the latest state could not be loaded */}
      {(isDisconnected || staleReason !== null) && (
        <div
          role="status"
          style={{
            background: "var(--warning-soft)",
            border: "1px solid var(--warning)",
            borderRadius: 8,
            padding: "10px 16px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            color: "var(--text)",
            fontSize: 13,
          }}
        >
          <span>
            {staleReason !== null
              ? `This case may be out of date. ${errorMessage(staleReason, "It could not be reloaded.")}`
              : "Live updates are not available for this case. It may be out of date."}
          </span>
          <button
            type="button"
            onClick={() => {
              if (isDisconnected) setConnectionKey((k) => k + 1);
              refresh();
            }}
            style={{
              height: 28,
              padding: "0 12px",
              borderRadius: 6,
              border: "1px solid var(--border)",
              background: "var(--surface)",
              color: "var(--text)",
              fontSize: 12,
              fontWeight: 500,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            {isDisconnected ? "Reconnect" : "Refresh"}
          </button>
        </div>
      )}

      {/* ─── Sticky Header ──────────────────────────────────────────────────── */}
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: 20,
          background: "var(--bg)",
          paddingTop: 8,
          paddingBottom: 12,
          borderBottom: "1px solid var(--border)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          {/* Left: back link + case id + customer + amount + domain */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <Link
              href="/customer"
              aria-label="Back to simulator"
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
                    fontSize: 12,
                    fontWeight: 500,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: "var(--accent-soft)",
                    color: "var(--accent)",
                    textTransform: "capitalize",
                  }}
                >
                  {caseRecord.domain}
                </span>

                {caseRecord.presetTag && (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 500,
                      padding: "2px 6px",
                      borderRadius: 4,
                      background: "var(--surface-2)",
                      color: "var(--text-muted)",
                    }}
                  >
                    Preset: {caseRecord.presetTag}
                  </span>
                )}
              </div>

              <div
                style={{
                  fontSize: 12,
                  color: "var(--text-muted)",
                  marginTop: 2,
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                }}
              >
                <span>
                  Customer: <strong>{caseRecord.customerName}</strong> (
                  {caseRecord.customerTier})
                </span>
                <span>·</span>
                <span>
                  Amount:{" "}
                  <strong
                    style={{
                      color: "var(--text)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {formatINR(caseRecord.requestedAmount)}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          {/* Right: status chip + elapsed timer + test ws drop */}
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {/* Status Chip */}
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "4px 12px",
                borderRadius: 999,
                fontSize: 12,
                fontWeight: 600,
                background:
                  view.phase === "failed"
                    ? "var(--danger-soft)"
                    : isWaiting
                    ? "var(--warning-soft)"
                    : view.phase !== "completed"
                    ? "var(--surface-2)"
                    : view.verdict === "DENY"
                    ? "var(--danger-soft)"
                    : "var(--success-soft)",
                color:
                  view.phase === "failed"
                    ? "var(--danger)"
                    : isWaiting
                    ? "var(--warning)"
                    : view.phase === "not-started"
                    ? "var(--text-muted)"
                    : view.phase === "running"
                    ? "var(--accent)"
                    : view.verdict === "DENY"
                    ? "var(--danger)"
                    : "var(--success)",
                border: "1px solid var(--border)",
              }}
            >
              {view.phase === "failed" ? (
                <>
                  <AlertOctagon size={14} strokeWidth={2} />
                  <span>PROCESSING FAILED</span>
                </>
              ) : isWaiting ? (
                <>
                  <AlertTriangle size={14} strokeWidth={2} />
                  <span>WAITING FOR REVIEW</span>
                </>
              ) : view.phase === "not-started" ? (
                <>
                  <Clock size={14} strokeWidth={1.5} />
                  <span>Not started</span>
                </>
              ) : view.phase === "running" ? (
                <>
                  <Activity size={14} strokeWidth={1.5} />
                  <span>Pipeline running</span>
                </>
              ) : view.verdict === "DENY" ? (
                <>
                  <ShieldAlert size={14} strokeWidth={2} />
                  <span>DENIED</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={14} strokeWidth={2} />
                  <span>RESOLVED (ALLOW)</span>
                </>
              )}
            </div>

            {/* Elapsed Timer */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 13,
                fontFamily: "var(--font-mono)",
                color: isWaiting ? "var(--warning)" : "var(--text-muted)",
                background: "var(--surface)",
                padding: "4px 10px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                fontVariantNumeric: "tabular-nums",
              }}
              title={
                isLive
                  ? "Processing time measured by the backend"
                  : isWaiting
                  ? "Timer frozen while waiting for reviewer"
                  : "Active pipeline processing time"
              }
            >
              <Clock size={14} strokeWidth={1.5} />
              <span>
                {isLive ? formatLatency(totalLatencyMs, "s") : `${elapsedSeconds}s`}
              </span>
              {!isLive && isWaiting && (
                <span style={{ fontSize: 10, color: "var(--warning)" }}>
                  (paused)
                </span>
              )}
            </div>

            {/* Simulate WS Drop button for verification */}
            {!isLive && <button
              type="button"
              onClick={() => simulateWsDrop(caseId)}
              title="Test WebSocket drop & backoff reconnection"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                height: 28,
                padding: "0 8px",
                borderRadius: 6,
                background: "var(--surface-2)",
                color: "var(--text-muted)",
                border: "1px solid var(--border)",
                fontSize: 11,
                cursor: "pointer",
              }}
            >
              <WifiOff size={12} />
              <span>Drop WS</span>
            </button>}

            {isLive && view.phase === "not-started" && (
              <button
                type="button"
                disabled={isActing}
                onClick={handleStart}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  height: 32,
                  padding: "0 14px",
                  borderRadius: 8,
                  border: "none",
                  background: "var(--accent)",
                  color: "var(--on-accent)",
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: isActing ? "not-allowed" : "pointer",
                }}
              >
                <Play size={13} />
                <span>Start processing</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {actionError && <InlineAlert>{actionError}</InlineAlert>}

      {/* ─── Two-Column Grid: Pipeline (40%) and Detail Tabs (60%) ─────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column (about 40%): Agent Roster, Pipeline Stepper, Agent Feed */}
        <div
          className="lg:col-span-5"
          style={{ display: "flex", flexDirection: "column", gap: 16 }}
        >
          {/* Agent Roster Strip */}
          <AgentRoster
            agents={view.roster}
            showHumanReview={view.showHumanReview}
          />

          {/* Custom CSS Vertical Pipeline Stepper */}
          <div
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: 16,
              background: "var(--surface)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 12,
              }}
            >
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: "var(--text)",
                  letterSpacing: "0.02em",
                }}
              >
                EXECUTION PIPELINE
              </span>
              <span style={{ fontSize: 11, color: "var(--text-faint)" }}>
                Click node to view details
              </span>
            </div>

            <PipelineStepper
              nodes={view.nodes}
              selectedNode={selectedNode}
              onSelectNode={handleSelectNode}
              onRetryNode={handleRetryNode}
              showHumanReview={view.showHumanReview}
            />
          </div>

          {/* Collapsible Agent Message Feed */}
          <AgentFeed messages={view.messages} />
        </div>

        {/* Right Column (about 60%): Detail Tabs */}
        <div
          className="lg:col-span-7"
          style={{ display: "flex", flexDirection: "column", gap: 16 }}
        >
          {/* Tab Navigation */}
          <div
            role="tablist"
            aria-label="Case details"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              borderBottom: "1px solid var(--border)",
              paddingBottom: 8,
              overflowX: "auto",
            }}
          >
            {[
              { id: "decision", label: "Decision", icon: CheckCircle2 },
              {
                id: "citations",
                label: `Citations (${view.citations.length})`,
                icon: FileText,
              },
              {
                id: "enforcement",
                label: `Enforcement (${view.checks.length})`,
                icon: Layers,
              },
              { id: "timeline", label: "Timeline", icon: History },
              {
                id: "audit",
                label: `Audit (${view.audit.length})`,
                icon: Activity,
              },
            ].map((tab) => {
              const isActive = activeTab === tab.id;
              const Icon = tab.icon;

              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id as typeof activeTab)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    height: 34,
                    padding: "0 14px",
                    borderRadius: 8,
                    background: isActive ? "var(--accent-soft)" : "transparent",
                    color: isActive ? "var(--accent)" : "var(--text-muted)",
                    border: "none",
                    fontSize: 13,
                    fontWeight: isActive ? 600 : 450,
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    transition: "all 150ms ease-out",
                  }}
                >
                  <Icon size={14} strokeWidth={1.5} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Tab Content Panels */}
          <div>
            {/* 1. Decision Tab */}
            {activeTab === "decision" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                {view.refund && <RefundStatus refund={view.refund} />}
                <DecisionPanel
                  phase={view.phase}
                  verdict={view.verdict}
                  decision={view.decision}
                  requestedAmount={caseRecord.requestedAmount}
                  recommendedAmount={view.recommendedAmount}
                  approvedAmount={view.approvedAmount}
                  rejectionReason={view.rejectionReason}
                  failureMessage={view.failure?.message}
                  defaultModifiedAmount={caseRecord.hitlModifiedAmount}
                  confidence={view.confidence}
                  riskLevel={view.riskLevel}
                  reasoningSummary={view.reasoningSummary}
                  hitlResolved={view.hitlResolved}
                  onApproveReview={handleApproveReview}
                  onRejectReview={handleRejectReview}
                  isReviewing={isActing}
                />
              </div>
            )}

            {/* 2. Policy Citations Tab */}
            {activeTab === "citations" && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <h3
                    style={{
                      fontSize: 14,
                      fontWeight: 600,
                      color: "var(--text)",
                      margin: 0,
                    }}
                  >
                    Retrieved policy evidence & clauses
                  </h3>
                  <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                    Dense vector similarity retrieval
                  </span>
                </div>

                {view.citations.length === 0 ? (
                  <div
                    style={{
                      border: "1px solid var(--border)",
                      borderRadius: 12,
                      padding: 32,
                      background: "var(--surface)",
                      textAlign: "center",
                      color: "var(--text-muted)",
                      fontSize: 14,
                    }}
                  >
                    {view.phase === "completed" || view.phase === "failed"
                      ? "No policy citations were recorded for this case."
                      : "No citations retrieved yet. The Retrieval Agent extracts citations once POLICY_RETRIEVAL executes."}
                  </div>
                ) : (
                  view.citations.map((c, idx) => (
                    <CitationCard key={c.chunkId || idx} citation={c} />
                  ))
                )}
              </div>
            )}

            {/* 3. Enforcement Checks Tab */}
            {activeTab === "enforcement" && (
              <EnforcementChecklist
                checks={view.checks}
                verdict={view.verdict}
              />
            )}

            {/* 4. Timeline Tab */}
            {activeTab === "timeline" && (
              <Timeline
                latencies={view.latencies}
                totalTimeMs={totalLatencyMs}
                traceId={caseRecord.traceId}
              />
            )}

            {/* 5. Audit Tab */}
            {activeTab === "audit" && <AuditList events={view.audit} />}
          </div>
        </div>
      </div>

      {/* Screen Reader polite live region */}
      <div
        aria-live="polite"
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: "hidden",
          clip: "rect(0, 0, 0, 0)",
          whiteSpace: "nowrap",
          border: 0,
        }}
      >
        {view.announcement}
      </div>
    </div>
  );
}
