import { describe, expect, it } from "vitest";
import {
  DEMO_PLACE,
  DEMO_RUNS,
  HANDOFF_MAX_BYTES,
  HandoffState,
  Place,
  SCHEMA_VERSION,
  parsePlacePayload,
  utf8ByteLength,
} from "@benchpass/shared";

describe("Place strict schema", () => {
  it("accepts valid summary, samples, and step places", () => {
    expect(Place.parse({ v: 1, runId: "R-0427", view: "summary" })).toEqual({
      v: 1,
      runId: "R-0427",
      view: "summary",
    });

    expect(Place.parse({ v: 1, runId: "R-0428", view: "samples" })).toEqual({
      v: 1,
      runId: "R-0428",
      view: "samples",
    });

    expect(
      Place.parse({ v: 1, runId: "R-0427", view: "step", sampleRef: "s07", step: 3 }),
    ).toEqual(DEMO_PLACE);

    expect(Place.parse({ v: 1, runId: "R-0001", view: "step", sampleRef: "s01", step: 1 })).toBeTruthy();
    expect(Place.parse({ v: 1, runId: "R-9999", view: "step", sampleRef: "s99", step: 20 })).toBeTruthy();
  });

  it("rejects extra fields (strict mode)", () => {
    const base = { v: 1, runId: "R-0427", view: "step", sampleRef: "s07", step: 3 };

    expect(Place.safeParse({ ...base, extra: "nope" }).success).toBe(false);
    expect(Place.safeParse({ ...base, token: "secret" }).success).toBe(false);
    expect(Place.safeParse({ ...base, patientName: "Jane Doe" }).success).toBe(false);
    expect(Place.safeParse({ ...base, error: "Thermal fault" }).success).toBe(false);
    expect(Place.safeParse({ ...base, label: "SPEC-0427-07" }).success).toBe(false);
  });

  it("rejects missing required fields", () => {
    expect(Place.safeParse({}).success).toBe(false);
    expect(Place.safeParse({ runId: "R-0427", view: "summary" }).success).toBe(false);
    expect(Place.safeParse({ v: 1, view: "summary" }).success).toBe(false);
    expect(Place.safeParse({ v: 1, runId: "R-0427" }).success).toBe(false);
  });

  it("rejects invalid field formats and out-of-range numbers", () => {
    expect(Place.safeParse({ v: 2, runId: "R-0427", view: "summary" }).success).toBe(false);
    expect(Place.safeParse({ v: 1, runId: "0427", view: "summary" }).success).toBe(false);
    expect(Place.safeParse({ v: 1, runId: "R-427", view: "summary" }).success).toBe(false);
    expect(Place.safeParse({ v: 1, runId: "R-0427", view: "detail" }).success).toBe(false);
    expect(
      Place.safeParse({ v: 1, runId: "R-0427", view: "step", sampleRef: "s7", step: 3 }).success,
    ).toBe(false);
    expect(
      Place.safeParse({ v: 1, runId: "R-0427", view: "step", sampleRef: "s07", step: 0 }).success,
    ).toBe(false);
    expect(
      Place.safeParse({ v: 1, runId: "R-0427", view: "step", sampleRef: "s07", step: 21 }).success,
    ).toBe(false);
    expect(
      Place.safeParse({ v: 1, runId: "R-0427", view: "step", sampleRef: "s07", step: 3.5 }).success,
    ).toBe(false);
  });

  it("rejects payloads larger than 1024 bytes", () => {
    const validRaw = JSON.stringify(DEMO_PLACE);
    expect(parsePlacePayload(validRaw)).toEqual({ ok: true, data: DEMO_PLACE });

    // Exactly 1025 ASCII bytes
    const padding = " ".repeat(HANDOFF_MAX_BYTES + 1 - validRaw.length);
    const oversizedRaw = `${validRaw}${padding}`;
    expect(utf8ByteLength(oversizedRaw)).toBe(HANDOFF_MAX_BYTES + 1);
    expect(parsePlacePayload(oversizedRaw)).toEqual({ ok: false, reason: "oversized" });

    // Multi-byte UTF-8 payload exceeding 1024 bytes even with fewer than 1024 characters
    const multiByteOversized = JSON.stringify({
      v: SCHEMA_VERSION,
      runId: "R-0427",
      view: "summary",
      extra: "€".repeat(400),
    });
    expect(multiByteOversized.length).toBeLessThan(HANDOFF_MAX_BYTES);
    expect(utf8ByteLength(multiByteOversized)).toBeGreaterThan(HANDOFF_MAX_BYTES);
    expect(parsePlacePayload(multiByteOversized)).toEqual({ ok: false, reason: "oversized" });
  });

  it("rejects malformed JSON and invalid handoff states", () => {
    expect(parsePlacePayload("{not-json")).toEqual({ ok: false, reason: "invalid_json" });
    expect(parsePlacePayload(JSON.stringify({ v: 1, runId: "R-0427", view: "summary", extra: 1 }))).toEqual({
      ok: false,
      reason: "invalid_schema",
    });

    expect(HandoffState.parse("PENDING")).toBe("PENDING");
    expect(HandoffState.parse("CLAIMED")).toBe("CLAIMED");
    expect(HandoffState.parse("CANCELLED")).toBe("CANCELLED");
    expect(HandoffState.parse("EXPIRED")).toBe("EXPIRED");
    expect(HandoffState.safeParse("UNKNOWN").success).toBe(false);
  });
});

describe("3-run demo fixtures", () => {
  it("provides 3 runs with R-0427 matching the plan counts and Sample 07 failure", () => {
    expect(DEMO_RUNS).toHaveLength(3);

    const r0427 = DEMO_RUNS.find((run) => run.runId === "R-0427");
    expect(r0427).toBeDefined();
    expect(r0427?.counts).toEqual({
      total: 24,
      done: 23,
      running: 0,
      queued: 0,
      failed: 1,
    });

    const sample07 = r0427?.samples.find((s) => s.ref === "s07");
    expect(sample07).toBeDefined();
    expect(sample07?.displayName).toBe("Sample 07");
    expect(sample07?.status).toBe("failed");
    expect(sample07?.currentStep).toBe(3);
  });

  it("keeps counts consistent and produces valid Place objects for all runs and samples", () => {
    for (const run of DEMO_RUNS) {
      expect(run.samples).toHaveLength(run.counts.total);

      const summaryPlace = Place.parse({
        v: SCHEMA_VERSION,
        runId: run.runId,
        view: "summary",
      });
      expect(summaryPlace.runId).toBe(run.runId);

      for (const sample of run.samples) {
        const stepPlace = Place.parse({
          v: SCHEMA_VERSION,
          runId: run.runId,
          view: "step",
          sampleRef: sample.ref,
          step: sample.currentStep,
        });
        expect(stepPlace.sampleRef).toBe(sample.ref);
      }
    }
  });
});
