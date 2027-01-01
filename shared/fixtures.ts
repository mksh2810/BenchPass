import { Place, SCHEMA_VERSION } from "./schema.js";

export type SampleStatus = "done" | "running" | "queued" | "failed";

export interface RunStep {
  readonly step: number;
  readonly name: string;
  readonly status: SampleStatus;
  readonly note: string;
  readonly logs: readonly string[];
}

export interface RunSample {
  readonly ref: string;
  readonly displayName: string;
  readonly maskedLabel: string;
  readonly labLabel: string;
  readonly status: SampleStatus;
  readonly currentStep: number;
  readonly steps: readonly RunStep[];
}

export interface RunCounts {
  readonly total: number;
  readonly done: number;
  readonly running: number;
  readonly queued: number;
  readonly failed: number;
}

export interface RunRecord {
  readonly runId: string;
  readonly title: string;
  readonly pipeline: string;
  readonly status: SampleStatus;
  readonly counts: RunCounts;
  readonly samples: readonly RunSample[];
}

export const PIPELINE_STAGES: readonly string[] = [
  "QC",
  "Align",
  "Call variants",
  "Annotate",
];

function buildLogs(
  sampleRef: string,
  stageName: string,
  stepNum: number,
  status: SampleStatus,
): readonly string[] {
  const prefix = `[${sampleRef}][step-${String(stepNum)}:${stageName.toLowerCase().replace(/\s+/g, "-")}]`;
  if (status === "done") {
    return [
      `${prefix} Starting ${stageName} worker (threads=4)`,
      `${prefix} Input checksum verified`,
      `${prefix} ${stageName} completed cleanly (exit=0)`,
    ];
  }
  if (status === "failed") {
    return [
      `${prefix} Starting ${stageName} worker (threads=4)`,
      `${prefix} Reading aligned BAM chunk 3/4`,
      `${prefix} ERROR: Variant caller exited with code 137 (region depth spike at chr7:55249071)`,
      `${prefix} Stage halted; intermediate files retained for repeat from step ${String(stepNum)}`,
    ];
  }
  if (status === "running") {
    return [
      `${prefix} Starting ${stageName} worker (threads=4)`,
      `${prefix} Processing batch 2/4...`,
    ];
  }
  return [`${prefix} Queued behind upstream stage`];
}

function buildSteps(
  sampleRef: string,
  sampleStatus: SampleStatus,
  currentStep: number,
): readonly RunStep[] {
  return PIPELINE_STAGES.map((name, index) => {
    const stepNum = index + 1;
    let status: SampleStatus;
    let note: string;

    if (sampleStatus === "done") {
      status = "done";
      note = `${name} passed all thresholds.`;
    } else if (sampleStatus === "queued") {
      status = "queued";
      note = "Waiting for compute slot.";
    } else if (sampleStatus === "failed") {
      if (stepNum < currentStep) {
        status = "done";
        note = `${name} passed.`;
      } else if (stepNum === currentStep) {
        status = "failed";
        note = "Variant caller exited with code 137; repeat from Call variants.";
      } else {
        status = "queued";
        note = "Skipped after prior stage failure.";
      }
    } else {
      if (stepNum < currentStep) {
        status = "done";
        note = `${name} passed.`;
      } else if (stepNum === currentStep) {
        status = "running";
        note = `Running ${name} on worker node.`;
      } else {
        status = "queued";
        note = "Pending.";
      }
    }

    return {
      step: stepNum,
      name,
      status,
      note,
      logs: buildLogs(sampleRef, name, stepNum, status),
    };
  });
}

function createSample(
  runCodeSuffix: string,
  indexOneBased: number,
  status: SampleStatus,
  currentStep: number,
): RunSample {
  const padded = String(indexOneBased).padStart(2, "0");
  const ref = `s${padded}`;
  return {
    ref,
    displayName: `Sample ${padded}`,
    maskedLabel: `••••-${padded}`,
    labLabel: `SPEC-${runCodeSuffix}-${padded}`,
    status,
    currentStep,
    steps: buildSteps(ref, status, currentStep),
  };
}

function buildSamplesFromPlan(
  runCodeSuffix: string,
  statuses: readonly { readonly status: SampleStatus; readonly step: number }[],
): readonly RunSample[] {
  return statuses.map((item, idx) => createSample(runCodeSuffix, idx + 1, item.status, item.step));
}

function computeCounts(samples: readonly RunSample[]): RunCounts {
  let done = 0;
  let running = 0;
  let queued = 0;
  let failed = 0;

  for (const sample of samples) {
    if (sample.status === "done") done += 1;
    else if (sample.status === "running") running += 1;
    else if (sample.status === "queued") queued += 1;
    else failed += 1;
  }

  return {
    total: samples.length,
    done,
    running,
    queued,
    failed,
  };
}

function makeRun(
  runId: string,
  title: string,
  pipeline: string,
  status: SampleStatus,
  samples: readonly RunSample[],
): RunRecord {
  return {
    runId,
    title,
    pipeline,
    status,
    counts: computeCounts(samples),
    samples,
  };
}

// R-0427: 24 samples -> 23 succeeded, 1 failed (Sample 07 at step 3: Call variants)
const r0427Samples = buildSamplesFromPlan("0427", [
  ...Array.from({ length: 6 }, () => ({ status: "done" as const, step: 4 })),
  { status: "failed" as const, step: 3 },
  ...Array.from({ length: 17 }, () => ({ status: "done" as const, step: 4 })),
]);

const r0428Samples = buildSamplesFromPlan("0428", [
  ...Array.from({ length: 4 }, () => ({ status: "done" as const, step: 4 })),
  ...Array.from({ length: 6 }, (_, idx) => ({
    status: "running" as const,
    step: (idx % 3) + 2,
  })),
  ...Array.from({ length: 2 }, () => ({ status: "queued" as const, step: 1 })),
]);

const r0426Samples = buildSamplesFromPlan(
  "0426",
  Array.from({ length: 8 }, () => ({ status: "done" as const, step: 4 })),
);

export const DEMO_RUNS: readonly RunRecord[] = [
  makeRun("R-0427", "Whole-Exome Trio Batch 0427", "germline-wes v2.4", "failed", r0427Samples),
  makeRun("R-0428", "RNA-Seq Cohort 0428", "rnaseq-quant v1.9", "running", r0428Samples),
  makeRun("R-0426", "Targeted Panel 0426", "amplicon-var v3.1", "done", r0426Samples),
];

export const DEMO_PLACE: Place = Place.parse({
  v: SCHEMA_VERSION,
  runId: "R-0427",
  view: "step",
  sampleRef: "s07",
  step: 3,
});
