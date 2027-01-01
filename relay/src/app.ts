import { randomInt, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import {
  HANDOFF_MAX_BYTES,
  HANDOFF_TTL_MS,
  RECEIVE_QR_TTL_MS,
  parsePlacePayload,
} from "@benchpass/shared";
import {
  SESSION_COOKIE_NAME,
  createRequireAuth,
  createSessionToken,
  getAuthenticatedUserId,
  isValidDemoUsername,
} from "./auth.js";
import type { FailureReason, RelayDb } from "./db.js";
import type { PushSender } from "./push.js";
import { createOriginCheck, createRateLimiter } from "./security.js";
import type { RelayWsHub } from "./ws.js";

export interface RelayAppOptions {
  readonly db: RelayDb;
  readonly allowedOrigins: readonly string[];
  readonly sessionSecret: string;
  readonly wsHub?: RelayWsHub;
  readonly pushSender?: PushSender;
  readonly webDistDir?: string;
  readonly now?: () => number;
  readonly rateLimit?: {
    readonly windowMs: number;
    readonly max: number;
  };
}

function statusForDbFailure(reason: FailureReason): number {
  switch (reason) {
    case "not_found":
      return 404;
    case "forbidden":
      return 403;
    case "expired":
      return 410;
    case "not_pending":
      return 409;
  }
}

function generateMatchCode(): string {
  return String(randomInt(0, 10_000)).padStart(4, "0");
}

export function createRelayApp(options: RelayAppOptions): Express {
  const app = express();
  const now = options.now ?? (() => Date.now());
  const requireAuth = createRequireAuth(options.sessionSecret);
  const originCheck = createOriginCheck(options.allowedOrigins);
  const rateLimiter = createRateLimiter({
    windowMs: options.rateLimit?.windowMs ?? 60_000,
    max: options.rateLimit?.max ?? 60,
    now,
  });

  app.disable("x-powered-by");
  app.use(originCheck);

  app.get("/api/health", (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.get("/api/me", requireAuth, (req, res) => {
    res.status(200).json({ userId: getAuthenticatedUserId(req) });
  });

  app.post("/api/login", express.json({ limit: "1kb" }), (req, res) => {
    const body = req.body as { username?: unknown } | undefined;
    if (!body || !isValidDemoUsername(body.username)) {
      res.status(400).json({ error: "invalid_username" });
      return;
    }

    const token = createSessionToken(body.username, options.sessionSecret);
    res.cookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
    res.status(200).json({ userId: body.username });
  });

  app.post("/api/logout", (_req, res) => {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
    res.status(200).json({ ok: true });
  });

  app.post(
    "/api/handoff",
    requireAuth,
    rateLimiter,
    express.text({ type: "application/json", limit: HANDOFF_MAX_BYTES }),
    (req, res) => {
      const rawBody = typeof req.body === "string" ? req.body : "";
      const parsed = parsePlacePayload(rawBody);

      if (!parsed.ok) {
        if (parsed.reason === "oversized") {
          res.status(413).json({ error: "payload_too_large" });
          return;
        }
        res.status(400).json({ error: "invalid_handoff_payload" });
        return;
      }

      const ownerId = getAuthenticatedUserId(req);
      const createdAt = now();
      const expiresAt = createdAt + HANDOFF_TTL_MS;
      const id = randomUUID();
      const rawTargetDevice = req.header("x-target-device-id");
      const targetDeviceId =
        typeof rawTargetDevice === "string" && rawTargetDevice.trim().length > 0
          ? rawTargetDevice.trim().slice(0, 64)
          : undefined;

      options.db.createHandoff({
        id,
        ownerId,
        place: parsed.data,
        ...(targetDeviceId !== undefined ? { targetDeviceId } : {}),
        now: createdAt,
        expiresAt,
      });

      options.wsHub?.notifyUser(
        ownerId,
        {
          type: "handoff_ready",
          id,
          expiresAt,
        },
        targetDeviceId,
      );

      if (options.pushSender) {
        const subs = options.db.listDeviceSubscriptions(ownerId);
        const filteredSubs = targetDeviceId ? subs.filter((s) => s.id === targetDeviceId) : subs;
        void options.pushSender.sendHandoffPush(filteredSubs, id);
      }

      res.status(201).json({
        id,
        state: "PENDING",
        expiresAt,
      });
    },
  );

  app.post("/api/handoff/:id/redeem", requireAuth, rateLimiter, (req, res) => {
    const id = req.params["id"];
    if (typeof id !== "string" || id.length === 0) {
      res.status(400).json({ error: "missing_id" });
      return;
    }

    const ownerId = getAuthenticatedUserId(req);
    const rawDeviceId = req.header("x-device-id");
    const deviceId =
      typeof rawDeviceId === "string" && rawDeviceId.trim().length > 0
        ? rawDeviceId.trim().slice(0, 64)
        : undefined;
    const result = options.db.redeemHandoff({
      id,
      ownerId,
      ...(deviceId !== undefined ? { deviceId } : {}),
      now: now(),
    });

    if (!result.ok) {
      if (result.reason === "expired") {
        options.wsHub?.notifyUser(ownerId, { type: "handoff_ended", id, state: "EXPIRED" });
      }
      res.status(statusForDbFailure(result.reason)).json({ error: result.reason });
      return;
    }

    options.wsHub?.notifyUser(ownerId, { type: "handoff_ended", id, state: "CLAIMED" });
    res.status(200).json({ id: result.id, place: result.place });
  });

  app.delete("/api/handoff/:id", requireAuth, rateLimiter, (req, res) => {
    const id = req.params["id"];
    if (typeof id !== "string" || id.length === 0) {
      res.status(400).json({ error: "missing_id" });
      return;
    }

    const ownerId = getAuthenticatedUserId(req);
    const result = options.db.cancelHandoff({ id, ownerId, now: now() });

    if (!result.ok) {
      if (result.reason === "expired") {
        options.wsHub?.notifyUser(ownerId, { type: "handoff_ended", id, state: "EXPIRED" });
      }
      res.status(statusForDbFailure(result.reason)).json({ error: result.reason });
      return;
    }

    options.wsHub?.notifyUser(ownerId, { type: "handoff_ended", id, state: "CANCELLED" });
    res.status(200).json({ id: result.id, state: "CANCELLED" });
  });

  // Step 6: Shared PC receive QR + 4-digit confirmation
  app.post("/api/receive", requireAuth, rateLimiter, express.json({ limit: "1kb" }), (req, res) => {
    const body = req.body as { pcLabel?: unknown } | undefined;
    const pcLabel =
      body && typeof body.pcLabel === "string" && body.pcLabel.trim().length > 0
        ? body.pcLabel.trim().slice(0, 48)
        : "Shared Bench PC";

    const ownerId = getAuthenticatedUserId(req);
    const createdAt = now();
    const expiresAt = createdAt + RECEIVE_QR_TTL_MS;
    const code = randomUUID();
    const matchCode = generateMatchCode();

    options.db.createReceiveCode({
      code,
      ownerId,
      matchCode,
      pcLabel,
      now: createdAt,
      expiresAt,
    });

    res.status(201).json({
      code,
      matchCode,
      pcLabel,
      expiresAt,
    });
  });

  app.get("/api/receive/:code/preview", requireAuth, rateLimiter, (req, res) => {
    const code = req.params["code"];
    if (typeof code !== "string" || code.length === 0) {
      res.status(400).json({ error: "missing_code" });
      return;
    }

    const ownerId = getAuthenticatedUserId(req);
    const preview = options.db.previewReceiveCode({ code, ownerId, now: now() });
    if (!preview.ok) {
      res.status(statusForDbFailure(preview.reason)).json({ error: preview.reason });
      return;
    }

    res.status(200).json({
      code: preview.code,
      matchCode: preview.matchCode,
      pcLabel: preview.pcLabel,
      expiresAt: preview.expiresAt,
    });
  });

  app.post(
    "/api/receive/:code/send",
    requireAuth,
    rateLimiter,
    express.text({ type: "application/json", limit: HANDOFF_MAX_BYTES }),
    (req, res) => {
      const code = req.params["code"];
      if (typeof code !== "string" || code.length === 0) {
        res.status(400).json({ error: "missing_code" });
        return;
      }

      const rawBody = typeof req.body === "string" ? req.body : "";
      const parsed = parsePlacePayload(rawBody);
      if (!parsed.ok) {
        if (parsed.reason === "oversized") {
          res.status(413).json({ error: "payload_too_large" });
          return;
        }
        res.status(400).json({ error: "invalid_handoff_payload" });
        return;
      }

      const ownerId = getAuthenticatedUserId(req);
      const currentTime = now();
      const consumed = options.db.consumeReceiveCode({ code, ownerId, now: currentTime });
      if (!consumed.ok) {
        res.status(statusForDbFailure(consumed.reason)).json({ error: consumed.reason });
        return;
      }

      const handoffId = randomUUID();
      const expiresAt = currentTime + HANDOFF_TTL_MS;
      options.db.createHandoff({
        id: handoffId,
        ownerId,
        place: parsed.data,
        now: currentTime,
        expiresAt,
      });

      options.wsHub?.notifyUser(ownerId, {
        type: "handoff_ready",
        id: handoffId,
        expiresAt,
      });

      res.status(201).json({
        id: handoffId,
        state: "PENDING",
        expiresAt,
        matchCode: consumed.matchCode,
      });
    },
  );

  // Step 7: Web Push subscription & device management
  app.get("/api/push/vapid-public-key", (_req, res) => {
    if (!options.pushSender) {
      res.status(503).json({ error: "push_unconfigured" });
      return;
    }
    res.status(200).json({ publicKey: options.pushSender.publicKey });
  });

  app.post("/api/push/subscribe", requireAuth, rateLimiter, express.json({ limit: "4kb" }), (req, res) => {
    const body = req.body as
      | {
          label?: unknown;
          subscription?: {
            endpoint?: unknown;
            keys?: { p256dh?: unknown; auth?: unknown };
          };
        }
      | undefined;

    const endpoint = body?.subscription?.endpoint;
    const p256dh = body?.subscription?.keys?.p256dh;
    const auth = body?.subscription?.keys?.auth;
    if (
      typeof endpoint !== "string" ||
      !endpoint.startsWith("https://") ||
      typeof p256dh !== "string" ||
      p256dh.length === 0 ||
      typeof auth !== "string" ||
      auth.length === 0
    ) {
      res.status(400).json({ error: "invalid_subscription" });
      return;
    }

    const label =
      typeof body?.label === "string" && body.label.trim().length > 0
        ? body.label.trim().slice(0, 48)
        : "Windows Laptop";

    const ownerId = getAuthenticatedUserId(req);
    const device = options.db.upsertDevice({
      id: randomUUID(),
      ownerId,
      label,
      endpoint,
      p256dh,
      auth,
      now: now(),
    });

    res.status(201).json({ device });
  });

  app.post("/api/devices/register", requireAuth, rateLimiter, express.json({ limit: "1kb" }), (req, res) => {
    const body = req.body as { id?: unknown; label?: unknown } | undefined;
    const id =
      typeof body?.id === "string" && body.id.trim().length > 0
        ? body.id.trim().slice(0, 64)
        : randomUUID();
    const label =
      typeof body?.label === "string" && body.label.trim().length > 0
        ? body.label.trim().slice(0, 48)
        : "Bench laptop";

    const ownerId = getAuthenticatedUserId(req);
    const device = options.db.registerDevicePresence({
      id,
      ownerId,
      label,
      now: now(),
    });

    res.status(200).json({
      device: {
        ...device,
        activeNow: options.wsHub?.isDeviceActive(ownerId, device.id) ?? false,
      },
    });
  });

  app.get("/api/devices", requireAuth, (req, res) => {
    const ownerId = getAuthenticatedUserId(req);
    const devices = options.db.listDevices(ownerId).map((d) => ({
      ...d,
      activeNow: options.wsHub?.isDeviceActive(ownerId, d.id) ?? false,
    }));
    res.status(200).json({ devices });
  });

  app.delete("/api/devices/:id", requireAuth, (req, res) => {
    const id = req.params["id"];
    if (typeof id !== "string" || id.length === 0) {
      res.status(400).json({ error: "missing_id" });
      return;
    }
    const ownerId = getAuthenticatedUserId(req);
    const outcome = options.db.deleteDevice({ id, ownerId });
    if (outcome === "not_found") {
      res.status(404).json({ error: "not_found" });
      return;
    }
    if (outcome === "forbidden") {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    res.status(200).json({ id, deleted: true });
  });

  if (options.webDistDir && existsSync(options.webDistDir)) {
    const distDir = options.webDistDir;
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith("index.html")) {
            res.setHeader("Cache-Control", "no-store");
          }
        },
      }),
    );
    app.get(["/", "/phone", "/laptop"], (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.sendFile(join(distDir, "index.html"));
    });
  }

  // Safe error handler: never log request bodies, payloads, cookies, or keys.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof err === "object" && err !== null && "status" in err && typeof err.status === "number"
        ? err.status
        : 500;

    if (status === 413) {
      res.status(413).json({ error: "payload_too_large" });
      return;
    }
    if (status === 400) {
      res.status(400).json({ error: "bad_request" });
      return;
    }
    res.status(500).json({ error: "internal_error" });
  });

  return app;
}
