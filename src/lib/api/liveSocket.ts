/**
 * liveSocket.ts — shared, self-healing WebSocket channels for Live mode.
 *
 * - One connection per path, however many subscribers it has; it closes with the last one.
 * - The access token goes in the query string (browsers cannot set headers on a WebSocket)
 *   and is refreshed first when it has expired.
 * - Browsers do not expose why a handshake was refused, so after a connection that never
 *   opened, an authenticated REST call decides: sign-in lost or access refused stops the
 *   channel, an unreachable backend keeps it retrying with exponential backoff.
 */

import { ApiError, apiFetch, getFreshToken, hasSession, subscribeSession } from "./client";
import { WsEvent } from "@/lib/schemas";

export type WsConnectionStatus =
  | "connecting"
  | "connected"
  | "reconnecting"
  /** Waiting for the user to sign in again; resumes by itself. */
  | "signed-out"
  /** Gave up: access refused, or the handshake keeps failing while REST works. */
  | "disconnected";

export interface ChannelSubscriber {
  onEvent: (event: WsEvent) => void;
  onStatus?: (status: WsConnectionStatus) => void;
  /** Called on every (re)connection, and at once if the channel is already connected. */
  onOpen?: () => void;
}

const MAX_DELAY_MS = 10_000;
/** A connection must survive this long before the backoff starts over. */
const STABLE_AFTER_MS = 5_000;
const MAX_REFUSED_HANDSHAKES = 4;

let _wsUrl = "";
const channels = new Map<string, Channel>();

export function configureWs(wsUrl: string): void {
  _wsUrl = wsUrl.replace(/\/+$/, "");
}

class Channel {
  private readonly subscribers = new Set<ChannelSubscriber>();
  private socket: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private attempt = 0;
  private refusedHandshakes = 0;
  private closed = false;
  private status: WsConnectionStatus = "connecting";
  private readonly stopWatchingSession: () => void;

  constructor(
    private readonly path: string,
    private readonly probePath: string
  ) {
    this.stopWatchingSession = subscribeSession(() => {
      if (this.status === "signed-out" && hasSession()) {
        this.attempt = 0;
        this.refusedHandshakes = 0;
        void this.connect();
      } else if (!hasSession()) {
        this.signOut();
      }
    });
    void this.connect();
  }

  add(subscriber: ChannelSubscriber): void {
    this.subscribers.add(subscriber);
    subscriber.onStatus?.(this.status);
    if (this.status === "connected") subscriber.onOpen?.();
  }

  /** Returns true when no subscriber is left and the channel has closed itself. */
  remove(subscriber: ChannelSubscriber): boolean {
    this.subscribers.delete(subscriber);
    if (this.subscribers.size > 0) return false;
    this.closed = true;
    this.stopWatchingSession();
    this.dropSocket();
    return true;
  }

  private setStatus(status: WsConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.subscribers.forEach((s) => s.onStatus?.(status));
  }

  private dropSocket(): void {
    clearTimeout(this.timer);
    const socket = this.socket;
    this.socket = null; // handlers of a socket that is not the current one do nothing
    socket?.close();
  }

  private signOut(): void {
    this.dropSocket();
    this.setStatus("signed-out");
  }

  private async connect(): Promise<void> {
    this.dropSocket();
    this.setStatus(this.attempt === 0 ? "connecting" : "reconnecting");

    let token: string;
    try {
      token = await getFreshToken();
    } catch (err) {
      if (!this.closed) this.handleFailure(err);
      return;
    }
    if (this.closed || this.socket) return;

    let socket: WebSocket;
    try {
      socket = new WebSocket(`${_wsUrl}${this.path}?access_token=${encodeURIComponent(token)}`);
    } catch {
      this.setStatus("disconnected"); // the configured WebSocket URL is not valid
      return;
    }
    this.socket = socket;
    let openedAt = 0;

    socket.addEventListener("open", () => {
      if (this.socket !== socket) return;
      openedAt = Date.now();
      this.refusedHandshakes = 0;
      this.setStatus("connected");
      this.subscribers.forEach((s) => s.onOpen?.());
    });

    socket.addEventListener("message", (message) => {
      if (this.socket !== socket) return;
      const event = parseFrame(message.data);
      if (event) this.subscribers.forEach((s) => s.onEvent(event));
    });

    socket.addEventListener("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (openedAt && Date.now() - openedAt >= STABLE_AFTER_MS) this.attempt = 0;
      if (openedAt) this.scheduleReconnect();
      else void this.diagnoseRefusal();
    });
  }

  private scheduleReconnect(): void {
    this.setStatus("reconnecting");
    const delay = Math.min(1000 * 2 ** this.attempt, MAX_DELAY_MS);
    this.attempt++;
    this.timer = setTimeout(() => void this.connect(), delay);
  }

  private async diagnoseRefusal(): Promise<void> {
    this.setStatus("reconnecting");
    try {
      await apiFetch(this.probePath);
    } catch (err) {
      if (!this.closed) this.handleFailure(err);
      return;
    }
    if (this.closed) return;
    this.refusedHandshakes++;
    if (this.refusedHandshakes >= MAX_REFUSED_HANDSHAKES) this.setStatus("disconnected");
    else this.scheduleReconnect();
  }

  private handleFailure(err: unknown): void {
    const status = err instanceof ApiError ? err.status : 0;
    if (status === 401 && !hasSession()) this.signOut();
    else if (status >= 400 && status < 500) this.setStatus("disconnected");
    else this.scheduleReconnect();
  }
}

function parseFrame(data: unknown): WsEvent | null {
  try {
    const parsed = WsEvent.safeParse(JSON.parse(String(data)));
    if (parsed.success) return parsed.data;
  } catch {
    // Not JSON: dropped below.
  }
  if (process.env.NODE_ENV === "development") {
    console.warn("[WS] dropped a frame that does not match the event schema");
  }
  return null;
}

/**
 * Subscribes to a channel, opening its connection if needed.
 *
 * @param path       e.g. `/ws/tenant`
 * @param probePath  REST path that the same user must be able to read for access to be valid
 */
export function subscribeChannel(
  path: string,
  probePath: string,
  subscriber: ChannelSubscriber
): () => void {
  const key = `${_wsUrl}${path}`;
  let channel = channels.get(key);
  if (!channel) {
    channel = new Channel(path, probePath);
    channels.set(key, channel);
  }
  const current = channel;
  current.add(subscriber);

  return () => {
    if (current.remove(subscriber) && channels.get(key) === current) channels.delete(key);
  };
}
