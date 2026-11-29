import type { AppSocketInboundEvent, AppSocketStatus } from '@coco/protocol';
import type { InMemoryAuthStore } from './authStore';
import { validateBackendUrl, type BackendConfig } from './config';

// Keepalive interval stays well inside backend app_ws_idle_timeout_s (default 300s).
export const APP_WS_KEEPALIVE_MS = 30_000;
export const APP_WS_RECONNECT_BASE_MS = 1_000;
export const APP_WS_RECONNECT_MAX_MS = 15_000;

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open', listener: () => void): void;
  addEventListener(type: 'message', listener: (ev: { data: unknown }) => void): void;
  addEventListener(type: 'error', listener: () => void): void;
  addEventListener(type: 'close', listener: (ev?: { code?: number; reason?: string }) => void): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface OpenAppSocketOptions {
  config: BackendConfig;
  auth: InMemoryAuthStore;
  onMessage: (event: AppSocketInboundEvent) => void;
  onStatus?: (status: AppSocketStatus) => void;
  webSocketFactory?: WebSocketFactory;
  keepaliveMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
}

export interface AppSocketHandle {
  close: () => void;
  sendJson: (frame: Record<string, unknown>) => boolean;
}

const WS_OPEN = 1;

/**
 * Opens `/ws/app` using the CoCo OS first-frame auth protocol (`app.auth`).
 *
 * Security invariants:
 * - Never appends tokens to URL query parameters or cookies.
 * - Requires an in-memory `console` bearer token (fails closed with `no_token`).
 * - Immediately retires the socket, timers, and callbacks if the `console`
 *   credential revision changes (including A -> B -> A rotation).
 */
export function openAppSocket(options: OpenAppSocketOptions): AppSocketHandle | null {
  const token = options.auth.getToken('console');
  if (!token) {
    options.onStatus?.('no_token');
    return null;
  }

  const { appWsUrl } = validateBackendUrl(options.config.baseUrl, {
    allowInsecureLocalHttp: options.config.allowInsecureLocalHttp,
  });

  const factory: WebSocketFactory =
    options.webSocketFactory ??
    ((url: string) => new WebSocket(url) as unknown as WebSocketLike);

  const keepaliveMs = options.keepaliveMs ?? APP_WS_KEEPALIVE_MS;
  const reconnectBaseMs = options.reconnectBaseMs ?? APP_WS_RECONNECT_BASE_MS;
  const reconnectMaxMs = options.reconnectMaxMs ?? APP_WS_RECONNECT_MAX_MS;

  const revision = options.auth.getRevision('console');
  let closed = false;
  let ws: WebSocketLike | null = null;
  let keepaliveTimer: ReturnType<typeof setInterval> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;

  const isCurrent = () => !closed && options.auth.getRevision('console') === revision;

  const clearTimers = () => {
    if (keepaliveTimer !== undefined) {
      clearInterval(keepaliveTimer);
      keepaliveTimer = undefined;
    }
    if (reconnectTimer !== undefined) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
  };

  const setStatus = (status: AppSocketStatus) => {
    if (!isCurrent()) return;
    try {
      options.onStatus?.(status);
    } catch (error) {
      retire();
      throw error;
    }
  };

  let unsubscribe: () => void = () => {};

  const retire = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    clearTimers();
    const socket = ws;
    ws = null;
    try {
      socket?.close();
    } catch {
      // Already-closing transports are retired cleanly too.
    }
  };

  unsubscribe = options.auth.subscribe(() => {
    if (options.auth.getRevision('console') !== revision) {
      retire();
    }
  });

  const connect = () => {
    if (!isCurrent()) return;
    clearTimers();
    setStatus(attempt === 0 ? 'connecting' : 'reconnecting');
    if (!isCurrent()) return;

    let socket: WebSocketLike;
    try {
      socket = factory(appWsUrl);
    } catch (error) {
      retire();
      throw error;
    }
    ws = socket;
    let ended = false;
    const ownsSocket = () => isCurrent() && ws === socket && !ended;

    socket.addEventListener('open', () => {
      if (!ownsSocket()) return;
      // Authenticate exclusively via first application frame using the bound token.
      socket.send(JSON.stringify({ type: 'app.auth', token }));
      attempt = 0;
      setStatus('connected');
      if (!ownsSocket()) return;
      keepaliveTimer = setInterval(() => {
        if (ownsSocket() && socket.readyState === WS_OPEN) {
          socket.send(JSON.stringify({ type: 'ping' }));
        }
      }, keepaliveMs);
    });

    socket.addEventListener('message', (ev) => {
      if (!ownsSocket() || typeof ev.data !== 'string') return;
      try {
        const parsed = JSON.parse(ev.data) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const record = parsed as Record<string, unknown>;
          if (typeof record.type === 'string') {
            options.onMessage(record as AppSocketInboundEvent);
          }
        }
      } catch {
        // Ignore malformed server frames rather than crashing the UI.
      }
    });

    socket.addEventListener('error', () => {
      if (ownsSocket()) {
        setStatus('error');
      }
    });

    socket.addEventListener('close', (ev) => {
      if (!ownsSocket()) return;
      ended = true;
      if (keepaliveTimer !== undefined) {
        clearInterval(keepaliveTimer);
        keepaliveTimer = undefined;
      }
      if (ev?.code === 1008) {
        ws = null;
        setStatus('error');
        return;
      }
      setStatus('reconnecting');
      if (!isCurrent() || ws !== socket) return;
      const delay = Math.min(reconnectMaxMs, reconnectBaseMs * 2 ** Math.min(attempt, 4));
      attempt += 1;
      reconnectTimer = setTimeout(() => {
        if (isCurrent() && ws === socket) {
          connect();
        }
      }, delay);
    });
  };

  try {
    connect();
  } catch (error) {
    retire();
    throw error;
  }

  return {
    sendJson: (frame: Record<string, unknown>) => {
      if (!isCurrent() || !ws || ws.readyState !== WS_OPEN) return false;
      ws.send(JSON.stringify(frame));
      return true;
    },
    close: () => {
      if (closed) return;
      retire();
      if (options.auth.getRevision('console') === revision) {
        options.onStatus?.('disconnected');
      }
    },
  };
}
