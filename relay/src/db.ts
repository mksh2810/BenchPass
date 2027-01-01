import { DatabaseSync } from "node:sqlite";
import { Place, type HandoffState } from "@benchpass/shared";

export type FailureReason = "not_found" | "forbidden" | "expired" | "not_pending";

export type RedeemResult =
  | { readonly ok: true; readonly id: string; readonly place: Place }
  | { readonly ok: false; readonly reason: FailureReason };

export type CancelResult =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly reason: FailureReason };

export type ReceivePreviewResult =
  | {
      readonly ok: true;
      readonly code: string;
      readonly matchCode: string;
      readonly pcLabel: string;
      readonly expiresAt: number;
    }
  | { readonly ok: false; readonly reason: FailureReason };

export type ReceiveConsumeResult =
  | { readonly ok: true; readonly matchCode: string; readonly pcLabel: string }
  | { readonly ok: false; readonly reason: FailureReason };

export interface PublicDevice {
  readonly id: string;
  readonly label: string;
  readonly createdAt: number;
  readonly lastSeenAt: number;
}

export interface StoredPushSubscription {
  readonly id: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
}

export interface RelayDb {
  createHandoff: (params: {
    id: string;
    ownerId: string;
    place: Place;
    targetDeviceId?: string;
    now: number;
    expiresAt: number;
  }) => void;
  redeemHandoff: (params: {
    id: string;
    ownerId: string;
    deviceId?: string;
    now: number;
  }) => RedeemResult;
  cancelHandoff: (params: { id: string; ownerId: string; now: number }) => CancelResult;
  createReceiveCode: (params: {
    code: string;
    ownerId: string;
    matchCode: string;
    pcLabel: string;
    now: number;
    expiresAt: number;
  }) => void;
  previewReceiveCode: (params: {
    code: string;
    ownerId: string;
    now: number;
  }) => ReceivePreviewResult;
  consumeReceiveCode: (params: {
    code: string;
    ownerId: string;
    now: number;
  }) => ReceiveConsumeResult;
  registerDevicePresence: (params: {
    id: string;
    ownerId: string;
    label: string;
    now: number;
  }) => PublicDevice;
  upsertDevice: (params: {
    id: string;
    ownerId: string;
    label: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    now: number;
  }) => PublicDevice;
  listDevices: (ownerId: string) => readonly PublicDevice[];
  listDeviceSubscriptions: (ownerId: string) => readonly StoredPushSubscription[];
  deleteDevice: (params: { id: string; ownerId: string }) => "deleted" | "not_found" | "forbidden";
  close: () => void;
}

interface HandoffRow {
  owner_id: string;
  target_device_id: string | null;
  state: HandoffState;
  expires_at: number;
}

interface ReceiveRow {
  code: string;
  owner_id: string;
  match_code: string;
  pc_label: string;
  state: "PENDING" | "USED" | "EXPIRED";
  expires_at: number;
}

/**
 * Opens the SQLite database and prepares atomic handoff, receive-code, and device operations.
 */
export function createRelayDb(dbPath: string): RelayDb {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS handoffs (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      target_device_id TEXT,
      place_json TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('PENDING', 'CLAIMED', 'CANCELLED', 'EXPIRED')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      claimed_at INTEGER,
      cancelled_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS receive_codes (
      code TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      match_code TEXT NOT NULL,
      pc_label TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('PENDING', 'USED', 'EXPIRED')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      label TEXT NOT NULL,
      endpoint TEXT UNIQUE,
      p256dh TEXT,
      auth TEXT,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );
  `);

  // Safe migration for existing local sqlite files created before target_device_id / last_seen_at
  for (const alterSql of [
    "ALTER TABLE handoffs ADD COLUMN target_device_id TEXT",
    "ALTER TABLE devices ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0",
  ]) {
    try {
      db.exec(alterSql);
    } catch {
      // Column already exists
    }
  }

  // Migrate legacy devices table where endpoint/p256dh/auth had NOT NULL constraints
  const deviceCols = db.prepare("PRAGMA table_info(devices)").all() as {
    name: string;
    notnull: number;
  }[];
  const endpointCol = deviceCols.find((c) => c.name === "endpoint");
  if (endpointCol && endpointCol.notnull === 1) {
    db.exec(`
      CREATE TABLE devices_v2 (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        label TEXT NOT NULL,
        endpoint TEXT UNIQUE,
        p256dh TEXT,
        auth TEXT,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );
      INSERT INTO devices_v2 (id, owner_id, label, endpoint, p256dh, auth, created_at, last_seen_at)
      SELECT id, owner_id, label, endpoint, p256dh, auth, created_at, last_seen_at FROM devices;
      DROP TABLE devices;
      ALTER TABLE devices_v2 RENAME TO devices;
    `);
  }

  const insertStmt = db.prepare(`
    INSERT INTO handoffs (id, owner_id, target_device_id, place_json, state, created_at, expires_at)
    VALUES (?, ?, ?, ?, 'PENDING', ?, ?)
  `);

  const claimStmt = db.prepare(`
    UPDATE handoffs
    SET state = 'CLAIMED', claimed_at = ?
    WHERE id = ?
      AND owner_id = ?
      AND (target_device_id IS NULL OR target_device_id = ?)
      AND state = 'PENDING'
      AND expires_at > ?
    RETURNING place_json
  `);

  const cancelStmt = db.prepare(`
    UPDATE handoffs
    SET state = 'CANCELLED', cancelled_at = ?
    WHERE id = ? AND owner_id = ? AND state = 'PENDING' AND expires_at > ?
    RETURNING id
  `);

  const expireStmt = db.prepare(`
    UPDATE handoffs
    SET state = 'EXPIRED'
    WHERE id = ? AND state = 'PENDING' AND expires_at <= ?
  `);

  const inspectStmt = db.prepare(`
    SELECT owner_id, target_device_id, state, expires_at
    FROM handoffs
    WHERE id = ?
  `);

  const insertReceiveStmt = db.prepare(`
    INSERT INTO receive_codes (code, owner_id, match_code, pc_label, state, created_at, expires_at)
    VALUES (?, ?, ?, ?, 'PENDING', ?, ?)
  `);

  const inspectReceiveStmt = db.prepare(`
    SELECT code, owner_id, match_code, pc_label, state, expires_at
    FROM receive_codes
    WHERE code = ?
  `);

  const expireReceiveStmt = db.prepare(`
    UPDATE receive_codes
    SET state = 'EXPIRED'
    WHERE code = ? AND state = 'PENDING' AND expires_at <= ?
  `);

  const consumeReceiveStmt = db.prepare(`
    UPDATE receive_codes
    SET state = 'USED', used_at = ?
    WHERE code = ? AND owner_id = ? AND state = 'PENDING' AND expires_at > ?
    RETURNING match_code, pc_label
  `);

  const pruneDuplicatePresenceStmt = db.prepare(`
    DELETE FROM devices
    WHERE owner_id = ? AND label = ? AND id != ? AND endpoint IS NULL
  `);

  const registerPresenceStmt = db.prepare(`
    INSERT INTO devices (id, owner_id, label, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      owner_id = excluded.owner_id,
      label = excluded.label,
      last_seen_at = excluded.last_seen_at
    RETURNING id, label, created_at, last_seen_at
  `);

  const upsertDeviceStmt = db.prepare(`
    INSERT INTO devices (id, owner_id, label, endpoint, p256dh, auth, created_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      owner_id = excluded.owner_id,
      label = excluded.label,
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      last_seen_at = excluded.last_seen_at
    RETURNING id, label, created_at, last_seen_at
  `);

  const listDevicesStmt = db.prepare(`
    SELECT id, label, created_at, last_seen_at
    FROM devices
    WHERE owner_id = ?
    ORDER BY last_seen_at DESC, created_at DESC
  `);

  const listSubsStmt = db.prepare(`
    SELECT id, endpoint, p256dh, auth
    FROM devices
    WHERE owner_id = ? AND endpoint IS NOT NULL AND p256dh IS NOT NULL AND auth IS NOT NULL
  `);

  const inspectDeviceStmt = db.prepare(`
    SELECT owner_id
    FROM devices
    WHERE id = ?
  `);

  const deleteDeviceStmt = db.prepare(`
    DELETE FROM devices
    WHERE id = ? AND owner_id = ?
  `);

  function classifyFailure(
    id: string,
    ownerId: string,
    now: number,
    deviceId?: string,
  ): FailureReason {
    const row = inspectStmt.get(id) as HandoffRow | undefined;
    if (!row) {
      return "not_found";
    }
    if (row.owner_id !== ownerId) {
      return "forbidden";
    }
    if (row.target_device_id !== null && row.target_device_id !== (deviceId ?? "")) {
      return "forbidden";
    }
    if (row.state === "EXPIRED" || (row.state === "PENDING" && row.expires_at <= now)) {
      expireStmt.run(id, now);
      return "expired";
    }
    return "not_pending";
  }

  function classifyReceiveFailure(code: string, ownerId: string, now: number): FailureReason {
    const row = inspectReceiveStmt.get(code) as ReceiveRow | undefined;
    if (!row) {
      return "not_found";
    }
    if (row.owner_id !== ownerId) {
      return "forbidden";
    }
    if (row.state === "EXPIRED" || (row.state === "PENDING" && row.expires_at <= now)) {
      expireReceiveStmt.run(code, now);
      return "expired";
    }
    return "not_pending";
  }

  return {
    createHandoff({ id, ownerId, place, targetDeviceId, now, expiresAt }) {
      insertStmt.run(id, ownerId, targetDeviceId ?? null, JSON.stringify(place), now, expiresAt);
    },

    redeemHandoff({ id, ownerId, deviceId, now }) {
      const claimed = claimStmt.get(now, id, ownerId, deviceId ?? "", now) as
        | { place_json: string }
        | undefined;
      if (!claimed) {
        return { ok: false, reason: classifyFailure(id, ownerId, now, deviceId) };
      }

      const parsed = Place.safeParse(JSON.parse(claimed.place_json) as unknown);
      if (!parsed.success) {
        return { ok: false, reason: "not_pending" };
      }

      return { ok: true, id, place: parsed.data };
    },

    cancelHandoff({ id, ownerId, now }) {
      const cancelled = cancelStmt.get(now, id, ownerId, now) as { id: string } | undefined;
      if (!cancelled) {
        return { ok: false, reason: classifyFailure(id, ownerId, now) };
      }
      return { ok: true, id: cancelled.id };
    },

    createReceiveCode({ code, ownerId, matchCode, pcLabel, now, expiresAt }) {
      insertReceiveStmt.run(code, ownerId, matchCode, pcLabel, now, expiresAt);
    },

    previewReceiveCode({ code, ownerId, now }) {
      const row = inspectReceiveStmt.get(code) as ReceiveRow | undefined;
      if (!row) {
        return { ok: false, reason: "not_found" };
      }
      if (row.owner_id !== ownerId) {
        return { ok: false, reason: "forbidden" };
      }
      if (row.state === "EXPIRED" || (row.state === "PENDING" && row.expires_at <= now)) {
        expireReceiveStmt.run(code, now);
        return { ok: false, reason: "expired" };
      }
      if (row.state !== "PENDING") {
        return { ok: false, reason: "not_pending" };
      }
      return {
        ok: true,
        code: row.code,
        matchCode: row.match_code,
        pcLabel: row.pc_label,
        expiresAt: row.expires_at,
      };
    },

    consumeReceiveCode({ code, ownerId, now }) {
      const consumed = consumeReceiveStmt.get(now, code, ownerId, now) as
        | { match_code: string; pc_label: string }
        | undefined;
      if (!consumed) {
        return { ok: false, reason: classifyReceiveFailure(code, ownerId, now) };
      }
      return { ok: true, matchCode: consumed.match_code, pcLabel: consumed.pc_label };
    },

    registerDevicePresence({ id, ownerId, label, now }) {
      pruneDuplicatePresenceStmt.run(ownerId, label, id);
      const row = registerPresenceStmt.get(id, ownerId, label, now, now) as {
        id: string;
        label: string;
        created_at: number;
        last_seen_at: number;
      };
      return {
        id: row.id,
        label: row.label,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
      };
    },

    upsertDevice({ id, ownerId, label, endpoint, p256dh, auth, now }) {
      const row = upsertDeviceStmt.get(id, ownerId, label, endpoint, p256dh, auth, now, now) as {
        id: string;
        label: string;
        created_at: number;
        last_seen_at: number;
      };
      return {
        id: row.id,
        label: row.label,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
      };
    },

    listDevices(ownerId) {
      const rows = listDevicesStmt.all(ownerId) as {
        id: string;
        label: string;
        created_at: number;
        last_seen_at: number;
      }[];
      return rows.map((row) => ({
        id: row.id,
        label: row.label,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
      }));
    },

    listDeviceSubscriptions(ownerId) {
      return listSubsStmt.all(ownerId) as unknown as StoredPushSubscription[];
    },

    deleteDevice({ id, ownerId }) {
      const row = inspectDeviceStmt.get(id) as { owner_id: string } | undefined;
      if (!row) {
        return "not_found";
      }
      if (row.owner_id !== ownerId) {
        return "forbidden";
      }
      deleteDeviceStmt.run(id, ownerId);
      return "deleted";
    },

    close() {
      db.close();
    },
  };
}
