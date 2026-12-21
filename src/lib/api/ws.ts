/**
 * ws.ts — realtime subscriptions
 *
 * In Mock mode: delegates to mockEngine (no real WS connection).
 * In Live mode: uses the backend's two channels, /ws/cases/{id} and /ws/tenant.
 *
 * Each function returns a cleanup function. Components subscribe via this module only.
 */

import { getMode } from "./client";
import { getCase, getMockCaseRecord } from "./cases";
import { subscribeChannel, type WsConnectionStatus } from "./liveSocket";
import {
  startMockCase,
  abortMockCase,
  startMockIngestion,
  abortMockIngestion,
  subscribeMockEscalations,
} from "@/lib/mock/mockEngine";
import { getPolicy, uploadPolicy } from "./policies";
import type { CaseRecord, PolicyRecord, WsEvent } from "@/lib/schemas";

export { configureWs, type WsConnectionStatus } from "./liveSocket";

type Unsubscribe = () => void;

export interface CaseSubscriptionHandle {
  close: () => void;
  /** Reload the snapshot now, in order with the events being received. No-op in Mock mode. */
  refresh: () => void;
}

export interface CaseSubscription {
  onEvent: (event: WsEvent) => void;
  /** Authoritative state; replaces everything shown so far. */
  onSnapshot: (record: CaseRecord) => void;
  /** The snapshot could not be loaded; null once it has been. */
  onSnapshotError?: (err: unknown | null) => void;
  onStatusChange?: (status: WsConnectionStatus) => void;
}

// Active simulated drop triggers for testing
const mockDropTriggers = new Map<string, () => void>();

/** Mock mode: simulate a WebSocket drop to show the reconnect behaviour. */
export function simulateWsDrop(caseId: string): void {
  mockDropTriggers.get(caseId)?.();
}

/** Subscribe to one case: its events and, in Live mode, a snapshot on every (re)connection. */
export function subscribeToCase(caseId: string, sub: CaseSubscription): CaseSubscriptionHandle {
  return getMode() === "mock" ? subscribeMockCase(caseId, sub) : subscribeLiveCase(caseId, sub);
}

function subscribeMockCase(caseId: string, sub: CaseSubscription): CaseSubscriptionHandle {
  const record = getMockCaseRecord(caseId);
  sub.onStatusChange?.("connected");

  mockDropTriggers.set(caseId, () => {
    sub.onStatusChange?.("reconnecting");
    setTimeout(() => {
      sub.onStatusChange?.("connected");
      const current = getMockCaseRecord(caseId);
      if (current) sub.onSnapshot(current);
    }, 1500);
  });

  startMockCase(
    {
      caseId,
      triggersHitl: record?.triggersHitl ?? false,
      failNode: record?.failNode,
      hitlModifiedAmount: record?.hitlModifiedAmount,
    },
    sub.onEvent
  );

  return {
    close: () => {
      mockDropTriggers.delete(caseId);
      abortMockCase(caseId);
    },
    refresh: () => {},
  };
}

/**
 * The channel does not replay history. Every event carries a per-case `seq`, and a snapshot
 * says which `seq` it includes, so: load a snapshot on each connection, hold events back
 * meanwhile, ignore those it already includes, and load it again if a gap shows one was lost.
 */
function subscribeLiveCase(caseId: string, sub: CaseSubscription): CaseSubscriptionHandle {
  let closed = false;
  let lastSeq = 0;
  let syncing = false;
  let syncAgain = false;
  let staleSnapshots = 0;
  let held: WsEvent[] = [];

  const apply = (event: WsEvent) => {
    const seq = "seq" in event ? event.seq : undefined;
    if (seq !== undefined) {
      if (seq <= lastSeq) return;
      lastSeq = seq;
    }
    sub.onEvent(event);
    // The snapshot has the final refund and resolution data, which events only partly carry.
    if (event.type === "CASE_COMPLETED" || event.type === "NODE_FAILED") void sync();
  };

  async function sync(): Promise<void> {
    if (syncing) {
      syncAgain = true;
      return;
    }
    syncing = true;
    do {
      syncAgain = false;
      try {
        const snapshot = await getCase(caseId);
        if (closed) return;
        if (snapshot && (snapshot.lastSeq ?? 0) >= lastSeq) {
          lastSeq = snapshot.lastSeq ?? 0;
          staleSnapshots = 0;
          sub.onSnapshot(snapshot);
        } else if (staleSnapshots++ < 3) {
          // Older than the events already shown, so applying it would undo them. The backend
          // sends an event just before committing it: ask again shortly.
          await new Promise((resolve) => setTimeout(resolve, 400));
          if (closed) return;
          syncAgain = true;
        }
        sub.onSnapshotError?.(null);
      } catch (err) {
        if (closed) return;
        sub.onSnapshotError?.(err);
      }
    } while (syncAgain);
    syncing = false;

    const pending = held;
    held = [];
    pending.forEach(apply);
  }

  const unsubscribe = subscribeChannel(
    `/ws/cases/${encodeURIComponent(caseId)}`,
    `/api/tickets/${encodeURIComponent(caseId)}`,
    {
      onStatus: sub.onStatusChange,
      onOpen: () => void sync(),
      onEvent: (event) => {
        if (syncing) {
          held.push(event);
          return;
        }
        const seq = "seq" in event ? event.seq : undefined;
        if (seq !== undefined && seq > lastSeq + 1) {
          held.push(event);
          void sync();
          return;
        }
        apply(event);
      },
    }
  );

  return {
    close: () => {
      closed = true;
      unsubscribe();
    },
    refresh: () => void sync(),
  };
}

/** Live mode: the tenant channel carries escalation and policy ingestion events. */
function subscribeToTenant(onEvent: (event: WsEvent) => void, onOpen?: () => void): Unsubscribe {
  return subscribeChannel("/ws/tenant", "/api/tenants/current", { onEvent, onOpen });
}

/**
 * Subscribe to policy ingestion progress.
 *
 * @param policyId  Mock mode only reports this policy; Live mode reports all of the tenant's.
 */
export function subscribeToIngestion(
  policyId: string,
  onEvent: (event: WsEvent) => void
): Unsubscribe {
  if (getMode() === "mock") {
    startMockIngestion(policyId, onEvent);
    return () => abortMockIngestion(policyId);
  }
  return subscribeToTenant((event) => {
    if (event.type === "INGESTION_PROGRESS" && event.policyId === policyId) onEvent(event);
  });
}

/**
 * Subscribe to escalation events (HITL_REQUIRED, HITL_RESOLVED) across cases.
 *
 * @param onOpen  Live mode: called on every (re)connection, when events may have been missed.
 */
export function subscribeToEscalations(
  onEvent: (event: WsEvent) => void,
  onOpen?: () => void
): Unsubscribe {
  return getMode() === "mock"
    ? subscribeMockEscalations(onEvent)
    : subscribeToTenant(onEvent, onOpen);
}

export type IngestionProgress = Extract<WsEvent, { type: "INGESTION_PROGRESS" }>;

/**
 * Live mode: uploads a policy and resolves with it once a version is active.
 *
 * The tenant channel is opened first, because a failure can be reported before the upload
 * request returns. Completion is confirmed by reading the policy back: the backend announces
 * INDEXED before it commits the active version.
 */
export async function ingestPolicy(
  name: string,
  file: File,
  onProgress: (event: IngestionProgress) => void,
  signal: AbortSignal
): Promise<PolicyRecord> {
  const latest = new Map<string, IngestionProgress>();
  let policyId: string | undefined;
  const unsubscribe = subscribeToTenant((event) => {
    if (event.type !== "INGESTION_PROGRESS") return;
    latest.set(event.policyId, event);
    if (event.policyId === policyId) onProgress(event);
  });
  try {
    policyId = (await uploadPolicy(name, file)).policyId;
    const early = latest.get(policyId);
    if (early) onProgress(early);

    const deadline = Date.now() + INGESTION_TIMEOUT_MS;
    for (;;) {
      signal.throwIfAborted();
      const event = latest.get(policyId);
      if (event?.stage.toUpperCase() === "FAILED") {
        throw new Error(`Policy ingestion failed: ${event.error ?? "no reason given"}`);
      }
      const policy = await getPolicy(policyId);
      if (policy?.versions.some((v) => v.active)) return policy;
      if (Date.now() > deadline) {
        throw new Error("Policy ingestion did not finish in time. Check the policy library later.");
      }
      await new Promise((resolve) => setTimeout(resolve, INGESTION_POLL_MS));
    }
  } finally {
    unsubscribe();
  }
}

const INGESTION_POLL_MS = 1000;
const INGESTION_TIMEOUT_MS = 5 * 60 * 1000;
