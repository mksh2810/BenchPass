import type { Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { HandoffState } from "@benchpass/shared";
import { SESSION_COOKIE_NAME, parseCookies, verifySessionToken } from "./auth.js";

export type WsHandoffEvent =
  | { readonly type: "handoff_ready"; readonly id: string; readonly expiresAt: number }
  | {
      readonly type: "handoff_ended";
      readonly id: string;
      readonly state: Exclude<HandoffState, "PENDING">;
    };

export interface RelayWsHub {
  attach: (server: HttpServer) => void;
  notifyUser: (userId: string, event: WsHandoffEvent, targetDeviceId?: string) => void;
  isDeviceActive: (userId: string, deviceId: string) => boolean;
  close: () => void;
}

export interface RelayWsHubOptions {
  readonly allowedOrigins: readonly string[];
  readonly sessionSecret: string;
}

interface TrackedSocket {
  readonly ws: WebSocket;
  readonly deviceId: string | undefined;
}

function rejectUpgrade(socket: Duplex, statusLine: string): void {
  socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

export function createRelayWsHub(options: RelayWsHubOptions): RelayWsHub {
  const wss = new WebSocketServer({ noServer: true });
  const allowedSet = new Set(options.allowedOrigins);
  const socketsByUser = new Map<string, Set<TrackedSocket>>();

  wss.on("connection", (ws: WebSocket, userId: string, deviceId: string | undefined) => {
    let userSockets = socketsByUser.get(userId);
    if (!userSockets) {
      userSockets = new Set<TrackedSocket>();
      socketsByUser.set(userId, userSockets);
    }
    const entry: TrackedSocket = { ws, deviceId };
    userSockets.add(entry);

    const cleanup = (): void => {
      const set = socketsByUser.get(userId);
      if (!set) {
        return;
      }
      set.delete(entry);
      if (set.size === 0) {
        socketsByUser.delete(userId);
      }
    };

    ws.on("close", cleanup);
    ws.on("error", cleanup);
  });

  return {
    attach(server) {
      server.on("upgrade", (req, socket, head) => {
        const parsedUrl = new URL(req.url ?? "/", "http://localhost");
        if (parsedUrl.pathname !== "/ws") {
          rejectUpgrade(socket, "404 Not Found");
          return;
        }

        const origin = req.headers.origin;
        if (typeof origin === "string" && !allowedSet.has(origin)) {
          rejectUpgrade(socket, "403 Forbidden");
          return;
        }

        const cookies = parseCookies(req.headers.cookie);
        const token = cookies[SESSION_COOKIE_NAME];
        if (!token) {
          rejectUpgrade(socket, "401 Unauthorized");
          return;
        }

        const userId = verifySessionToken(token, options.sessionSecret);
        if (!userId) {
          rejectUpgrade(socket, "401 Unauthorized");
          return;
        }

        const rawDeviceId = parsedUrl.searchParams.get("deviceId");
        const deviceId =
          rawDeviceId && rawDeviceId.trim().length > 0 ? rawDeviceId.trim() : undefined;

        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit("connection", ws, userId, deviceId);
        });
      });
    },

    notifyUser(userId, event, targetDeviceId) {
      const userSockets = socketsByUser.get(userId);
      if (!userSockets || userSockets.size === 0) {
        return;
      }
      const payload = JSON.stringify(event);
      for (const entry of userSockets) {
        if (targetDeviceId && entry.deviceId !== targetDeviceId) {
          continue;
        }
        if (entry.ws.readyState === WebSocket.OPEN) {
          entry.ws.send(payload);
        }
      }
    },

    isDeviceActive(userId, deviceId) {
      const userSockets = socketsByUser.get(userId);
      if (!userSockets) {
        return false;
      }
      for (const entry of userSockets) {
        if (entry.deviceId === deviceId && entry.ws.readyState === WebSocket.OPEN) {
          return true;
        }
      }
      return false;
    },

    close() {
      for (const set of socketsByUser.values()) {
        for (const entry of set) {
          entry.ws.close();
        }
      }
      socketsByUser.clear();
      wss.close();
    },
  };
}
