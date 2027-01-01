import { mkdirSync } from "node:fs";
import { createServer, type Server as HttpServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Express } from "express";
import { createRelayApp, type RelayAppOptions } from "./app.js";
import { createRelayDb } from "./db.js";
import { createPushSender, type PushSender } from "./push.js";
import { createRelayWsHub, type RelayWsHub } from "./ws.js";

export { createRelayApp, type RelayAppOptions } from "./app.js";
export {
  createRelayDb,
  type RelayDb,
  type RedeemResult,
  type CancelResult,
  type ReceivePreviewResult,
  type ReceiveConsumeResult,
  type PublicDevice,
  type StoredPushSubscription,
} from "./db.js";
export { createPushSender, type PushSender, type PushSenderOptions } from "./push.js";
export { createRelayWsHub, type RelayWsHub, type WsHandoffEvent } from "./ws.js";

export interface RelayServerBundle {
  readonly app: Express;
  readonly server: HttpServer;
  readonly wsHub: RelayWsHub;
  readonly pushSender: PushSender;
  readonly close: () => void;
}

export function createRelayServer(
  options: Omit<RelayAppOptions, "wsHub" | "pushSender"> & { pushSender?: PushSender },
): RelayServerBundle {
  const wsHub = createRelayWsHub({
    allowedOrigins: options.allowedOrigins,
    sessionSecret: options.sessionSecret,
  });
  const pushSender = options.pushSender ?? createPushSender();
  const app = createRelayApp({ ...options, wsHub, pushSender });
  const server = createServer(app);
  wsHub.attach(server);

  return {
    app,
    server,
    wsHub,
    pushSender,
    close: () => {
      wsHub.close();
      server.close();
    },
  };
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  return resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const port = Number(process.env["PORT"] ?? "3000");
  const dbPath = process.env["DB_PATH"] ?? "./relay/data/benchpass.sqlite";
  const allowedOrigins = (
    process.env["ALLOWED_ORIGINS"] ??
    "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173"
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  const sessionSecret = process.env["SESSION_SECRET"] ?? "dev-only-insecure-secret";
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const webDistDir = resolve(currentDir, "../../web/dist");

  const vapidPublicKey = process.env["VAPID_PUBLIC_KEY"];
  const vapidPrivateKey = process.env["VAPID_PRIVATE_KEY"];
  const vapidSubject = process.env["VAPID_SUBJECT"];

  const pushSender = createPushSender({
    ...(vapidPublicKey !== undefined ? { vapidPublicKey } : {}),
    ...(vapidPrivateKey !== undefined ? { vapidPrivateKey } : {}),
    ...(vapidSubject !== undefined ? { vapidSubject } : {}),
  });

  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = createRelayDb(dbPath);
  const { server } = createRelayServer({
    db,
    allowedOrigins,
    sessionSecret,
    webDistDir,
    pushSender,
  });

  server.listen(port, () => {
    console.log(`BenchPass relay listening on http://localhost:${String(port)}`);
  });
}
