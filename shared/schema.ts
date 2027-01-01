import { z } from "zod";

export const SCHEMA_VERSION = 1 as const;
export const HANDOFF_MAX_BYTES = 1024;
export const HANDOFF_TTL_MS = 5 * 60 * 1000;
export const RECEIVE_QR_TTL_MS = 2 * 60 * 1000;

export const PlaceView = z.enum(["summary", "samples", "step"]);
export type PlaceView = z.infer<typeof PlaceView>;

export const Place = z
  .object({
    v: z.literal(SCHEMA_VERSION),
    runId: z.string().regex(/^R-\d{4}$/),
    view: PlaceView,
    sampleRef: z.string().regex(/^s\d{2}$/).optional(),
    step: z.number().int().min(1).max(20).optional(),
  })
  .strict();

export type Place = z.infer<typeof Place>;

export const HandoffState = z.enum(["PENDING", "CLAIMED", "CANCELLED", "EXPIRED"]);
export type HandoffState = z.infer<typeof HandoffState>;

export type ParsePlaceResult =
  | { readonly ok: true; readonly data: Place }
  | { readonly ok: false; readonly reason: "oversized" | "invalid_json" | "invalid_schema" };

/**
 * Computes UTF-8 byte length without relying on DOM or Node-specific globals.
 */
export function utf8ByteLength(input: string): number {
  let bytes = 0;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Validates raw JSON handoff text against the 1 KB limit and strict Place schema.
 */
export function parsePlacePayload(raw: string): ParsePlaceResult {
  if (utf8ByteLength(raw) > HANDOFF_MAX_BYTES) {
    return { ok: false, reason: "oversized" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { ok: false, reason: "invalid_json" };
  }

  const result = Place.safeParse(parsed);
  if (!result.success) {
    return { ok: false, reason: "invalid_schema" };
  }

  return { ok: true, data: result.data };
}
