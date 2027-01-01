import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Html5Qrcode } from "html5-qrcode";
import {
  DEMO_RUNS,
  PIPELINE_STAGES,
  SCHEMA_VERSION,
  type RunRecord,
  type RunSample,
} from "@benchpass/shared";
import {
  HiddenPrivacyScreen,
  PrivacyControls,
  SampleLabel,
  SessionBar,
  StatusBadge,
  ThemeToggle,
  cancelHandoff,
  createHandoff,
  getSessionUser,
  listDevices,
  loginDemo,
  logoutDemo,
  previewReceiveCode,
  sendToReceiveCode,
  useOnlineStatus,
  usePrivacyGuard,
  type DeviceInfo,
  type ReceiveCodeInfo,
} from "../shared/index.js";

type PhoneSection = "runs" | "loads" | "alerts" | "scan" | "files";
type PhoneStage = "runs" | "samples" | "log" | "laptop";

const DEMO_LOADS = [
  { id: "LD-101", title: "Plate P-0427-A", instrument: "Sequencer 01", detail: "24/24 wells", status: "done" as const },
  { id: "LD-102", title: "Reagent Kit R-19", instrument: "Sequencer 01", detail: "82% remaining", status: "running" as const },
  { id: "LD-103", title: "Flowcell FC-88", instrument: "Sequencer 02", detail: "Queued", status: "queued" as const },
] as const;

const DEMO_SHARED_FILES = [
  { name: "R-0427_qc_summary.tsv", size: "184 KB", updated: "2m ago" },
  { name: "s07_call_variants.stderr.log", size: "42 KB", updated: "4m ago" },
  { name: "R-0428_align_metrics.json", size: "310 KB", updated: "12m ago" },
] as const;

function getDefaultRun(): RunRecord {
  const first = DEMO_RUNS[0];
  if (!first) {
    throw new Error("DEMO_RUNS must contain at least one run");
  }
  return first;
}

function getDefaultSample(run: RunRecord): RunSample {
  const failed = run.samples.find((s) => s.status === "failed");
  const fallback = failed ?? run.samples[0];
  if (!fallback) {
    throw new Error(`Run ${run.runId} must contain at least one sample`);
  }
  return fallback;
}

function sortSamplesFailedFirst(samples: readonly RunSample[]): readonly RunSample[] {
  return [...samples].sort((a, b) => {
    if (a.status === "failed" && b.status !== "failed") return -1;
    if (a.status !== "failed" && b.status === "failed") return 1;
    return a.ref.localeCompare(b.ref);
  });
}

function formatLastSeen(device: DeviceInfo): string {
  if (device.activeNow) {
    return "Active now";
  }
  const diffMin = Math.max(1, Math.round((Date.now() - device.lastSeenAt) / 60_000));
  return `Last seen ${String(diffMin)}m ago`;
}

export function PhoneApp() {
  const guard = usePrivacyGuard();
  const isOnline = useOnlineStatus();
  const [userId, setUserId] = useState<string | null>(null);
  const [section, setSection] = useState<PhoneSection>("runs");
  const [stage, setStage] = useState<PhoneStage>("runs");

  const [selectedRunId, setSelectedRunId] = useState<string>(getDefaultRun().runId);
  const [selectedSampleRef, setSelectedSampleRef] = useState<string>(
    getDefaultSample(getDefaultRun()).ref,
  );
  const [selectedStep, setSelectedStep] = useState<number>(
    getDefaultSample(getDefaultRun()).currentStep,
  );

  const [devices, setDevices] = useState<readonly DeviceInfo[]>([]);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);

  const [pendingHandoffId, setPendingHandoffId] = useState<string | null>(null);
  const [handoffStatus, setHandoffStatus] = useState<string | null>(null);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  // Scan shared PC QR
  const [scanOpen, setScanOpen] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [receivePreview, setReceivePreview] = useState<ReceiveCodeInfo | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);

  // Scan sample tube label
  const [tubeInput, setTubeInput] = useState("");
  const [tubeCameraActive, setTubeCameraActive] = useState(false);
  const [tubeScanError, setTubeScanError] = useState<string | null>(null);
  const tubeScannerRef = useRef<Html5Qrcode | null>(null);

  const refreshDevices = useCallback((): void => {
    if (!userId) {
      setDevices([]);
      return;
    }
    setDevicesLoading(true);
    void listDevices()
      .then((list) => {
        setDevices(list);
      })
      .finally(() => {
        setDevicesLoading(false);
      });
  }, [userId]);

  useEffect(() => {
    void getSessionUser().then((user) => {
      setUserId(user);
    });
  }, []);

  useEffect(() => {
    if (section !== "runs" || stage !== "laptop" || !userId) {
      return;
    }
    refreshDevices();
    const intervalId = window.setInterval(() => {
      refreshDevices();
    }, 3000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [refreshDevices, section, stage, userId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && scanOpen) {
        setScanOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [scanOpen]);

  useEffect(() => {
    if (!cameraActive || !scanOpen) {
      return;
    }

    const scanner = new Html5Qrcode("benchpass-qr-reader");
    scannerRef.current = scanner;

    void scanner
      .start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          setManualCode(decodedText);
          setCameraActive(false);
          void previewReceiveCode(decodedText)
            .then((info) => {
              setReceivePreview(info);
              setHandoffError(null);
            })
            .catch((err: unknown) => {
              setHandoffError(err instanceof Error ? err.message : "Could not read QR code.");
            });
        },
        () => undefined,
      )
      .catch(() => {
        setCameraActive(false);
        setHandoffError("Camera permission denied or unavailable. Paste the code below.");
      });

    return () => {
      const current = scannerRef.current;
      scannerRef.current = null;
      if (current && current.isScanning) {
        void current.stop().catch(() => undefined);
      }
    };
  }, [cameraActive, scanOpen]);

  const openSampleFromTubeQuery = useCallback((rawQuery: string): boolean => {
    const q = rawQuery.trim().toLowerCase();
    if (!q) {
      setTubeScanError("Enter or scan a sample tube code (for example s07 or SPEC-0427-07).");
      return false;
    }
    for (const run of DEMO_RUNS) {
      const match = run.samples.find(
        (s) =>
          s.ref.toLowerCase() === q ||
          s.labLabel.toLowerCase() === q ||
          s.displayName.toLowerCase() === q,
      );
      if (match) {
        setTubeScanError(null);
        setSelectedRunId(run.runId);
        setSelectedSampleRef(match.ref);
        setSelectedStep(match.currentStep);
        setSection("runs");
        setStage("log");
        return true;
      }
    }
    setTubeScanError("No matching synthetic sample found. Try s07 or SPEC-0427-07.");
    return false;
  }, []);

  useEffect(() => {
    if (!tubeCameraActive || section !== "scan") {
      return;
    }

    const scanner = new Html5Qrcode("benchpass-tube-qr-reader");
    tubeScannerRef.current = scanner;

    void scanner
      .start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          setTubeInput(decodedText);
          setTubeCameraActive(false);
          openSampleFromTubeQuery(decodedText);
        },
        () => undefined,
      )
      .catch(() => {
        setTubeCameraActive(false);
        setTubeScanError("Camera permission denied or unavailable. Enter a tube code below.");
      });

    return () => {
      const current = tubeScannerRef.current;
      tubeScannerRef.current = null;
      if (current && current.isScanning) {
        void current.stop().catch(() => undefined);
      }
    };
  }, [openSampleFromTubeQuery, section, tubeCameraActive]);

  const activeRun = DEMO_RUNS.find((r) => r.runId === selectedRunId) ?? getDefaultRun();
  const sortedSamples = useMemo(
    () => sortSamplesFailedFirst(activeRun.samples),
    [activeRun.samples],
  );
  const activeSample =
    activeRun.samples.find((s) => s.ref === selectedSampleRef) ?? getDefaultSample(activeRun);
  const activeStepObj =
    activeSample.steps.find((s) => s.step === selectedStep) ?? activeSample.steps[0];
  const chosenDevice = devices.find((d) => d.id === selectedDeviceId) ?? null;

  const handleLogin = async (username: string): Promise<void> => {
    const loggedInUser = await loginDemo(username);
    setUserId(loggedInUser);
    setHandoffError(null);
  };

  const handleLogout = async (): Promise<void> => {
    await logoutDemo();
    setUserId(null);
    setPendingHandoffId(null);
    setHandoffStatus(null);
    setReceivePreview(null);
    setSelectedDeviceId(null);
    setSection("runs");
    setStage("runs");
  };

  const currentPlace = {
    v: SCHEMA_VERSION,
    runId: activeRun.runId,
    view: "step" as const,
    sampleRef: activeSample.ref,
    step: selectedStep,
  };

  const handleSendToChosenLaptop = (): void => {
    if (!isOnline) {
      setHandoffError("You are offline. Reconnect to send.");
      return;
    }
    if (!chosenDevice) {
      setHandoffError("Choose a laptop first.");
      return;
    }
    setSending(true);
    setHandoffError(null);
    setHandoffStatus(null);

    void createHandoff(currentPlace, chosenDevice.id)
      .then((created) => {
        setPendingHandoffId(created.id);
        setHandoffStatus(`Sent to ${chosenDevice.label}. Expires in 5 minutes.`);
      })
      .catch((err: unknown) => {
        setHandoffError(err instanceof Error ? err.message : "Could not send handoff.");
      })
      .finally(() => {
        setSending(false);
      });
  };

  const handleCancelHandoff = (): void => {
    if (!pendingHandoffId) {
      return;
    }
    const idToCancel = pendingHandoffId;
    setSending(true);
    void cancelHandoff(idToCancel)
      .then(() => {
        setPendingHandoffId(null);
        setHandoffStatus("Handoff cancelled.");
      })
      .catch((err: unknown) => {
        setHandoffError(err instanceof Error ? err.message : "Could not cancel handoff.");
      })
      .finally(() => {
        setSending(false);
      });
  };

  const handlePreviewCode = (): void => {
    const trimmed = manualCode.trim();
    if (!trimmed) {
      setHandoffError("Enter or scan a receive code from the shared PC.");
      return;
    }
    setHandoffError(null);
    void previewReceiveCode(trimmed)
      .then((info) => {
        setReceivePreview(info);
      })
      .catch((err: unknown) => {
        setReceivePreview(null);
        setHandoffError(err instanceof Error ? err.message : "Could not verify code.");
      });
  };

  const handleConfirmSendToPc = (): void => {
    if (!receivePreview) {
      return;
    }
    setSending(true);
    setHandoffError(null);
    void sendToReceiveCode(receivePreview.code, currentPlace)
      .then(() => {
        setHandoffStatus(
          `Sent to ${receivePreview.pcLabel} (match code ${receivePreview.matchCode}).`,
        );
        setReceivePreview(null);
        setManualCode("");
        setScanOpen(false);
      })
      .catch((err: unknown) => {
        setHandoffError(err instanceof Error ? err.message : "Could not send to shared PC.");
      })
      .finally(() => {
        setSending(false);
      });
  };

  const headingTitle = !userId
    ? "Sign in"
    : section === "loads"
      ? "Loads"
      : section === "alerts"
        ? "Alerts"
        : section === "scan"
          ? "Scan label"
          : section === "files"
            ? "Shared files"
            : stage === "runs"
              ? "Pipeline runs"
              : stage === "samples"
                ? `${activeRun.runId} samples`
                : stage === "log"
                  ? `${activeSample.displayName} log`
                  : "Choose laptop";

  return (
    <div className="mx-auto min-h-screen max-w-md bg-[var(--bg)] px-4 py-5 text-[var(--text)]">
      <header className="mb-4 space-y-3 border-b border-[var(--border)] pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-xs font-medium text-[var(--accent)]">BenchPass Phone</span>
            {!guard.isHidden && (
              <h1 className="mt-0.5 text-[24px] font-semibold leading-tight text-[var(--text)]">
                {headingTitle}
              </h1>
            )}
          </div>
          <ThemeToggle />
        </div>
        <SessionBar userId={userId} onLogin={handleLogin} onLogout={handleLogout} />
        {userId && <PrivacyControls guard={guard} isPhone />}
      </header>

      {!isOnline && (
        <p role="alert" className="bp-card mb-4 border-[var(--running)] text-xs text-[var(--running)]">
          Offline: reconnect to send a run to your laptop.
        </p>
      )}

      {!userId ? (
        <section aria-label="Sign in required" className="bp-card space-y-2 py-8 text-center">
          <p className="text-sm font-medium text-[var(--text)]">
            Sign in to view your pipeline runs
          </p>
          <p className="text-xs text-[var(--muted)]">
            Runs, loads, alerts, label scanning, and shared files stay hidden until you sign in.
          </p>
        </section>
      ) : guard.isHidden ? (
        <HiddenPrivacyScreen onResume={guard.resume} />
      ) : (
        <main className="space-y-4">
          {/* Primary Phone App Sections */}
          <nav aria-label="Phone app sections" className="grid grid-cols-5 gap-1 text-[11px]">
            {(
              [
                ["runs", "Runs"],
                ["loads", "Loads"],
                ["alerts", "Alerts"],
                ["scan", "Scan"],
                ["files", "Files"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-current={section === key ? "page" : undefined}
                onClick={() => {
                  setSection(key);
                }}
                className={`bp-btn px-1 text-center font-medium ${
                  section === key
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "border border-[var(--border)] bg-[var(--card)] text-[var(--muted)]"
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {section === "loads" && (
            <section aria-label="Loads list" className="space-y-3">
              {DEMO_LOADS.map((load) => (
                <div key={load.id} className="bp-card flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-[var(--text)]">{load.title}</div>
                    <div className="text-xs text-[var(--muted)]">
                      {load.instrument}, {load.detail}
                    </div>
                  </div>
                  <StatusBadge status={load.status} />
                </div>
              ))}
            </section>
          )}

          {section === "alerts" && (
            <section aria-label="Alert list" className="space-y-3">
              <div className="bp-card space-y-3 border-l-[3px] border-l-[var(--error)]">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[var(--text)]">
                      R-0427 Sample 07 failed
                    </div>
                    <div className="text-xs text-[var(--muted)]">
                      Call variants exited with code 137
                    </div>
                  </div>
                  <StatusBadge status="failed" />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRunId("R-0427");
                    setSelectedSampleRef("s07");
                    setSelectedStep(3);
                    setSection("runs");
                    setStage("log");
                  }}
                  className="bp-phone-btn w-full bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--on-accent)]"
                >
                  Inspect and hand off
                </button>
              </div>
              <div className="bp-card flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-[var(--text)]">Sequencer 02 wash buffer</div>
                  <div className="text-xs text-[var(--muted)]">20% remaining before next batch</div>
                </div>
                <StatusBadge status="running" labelOverride="Warning" />
              </div>
            </section>
          )}

          {section === "scan" && (
            <section aria-label="Sample label scanning" className="bp-card space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-[var(--text)]">
                  Scan sample tube label
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setTubeCameraActive((prev) => !prev);
                  }}
                  className="bp-btn border border-[var(--border)] px-3 text-xs text-[var(--text)]"
                >
                  {tubeCameraActive ? "Stop camera" : "Use camera"}
                </button>
              </div>
              {tubeCameraActive && (
                <div id="benchpass-tube-qr-reader" className="overflow-hidden rounded-lg" />
              )}
              <div className="flex gap-2">
                <label className="sr-only" htmlFor="tube-label-input">
                  Sample tube code
                </label>
                <input
                  id="tube-label-input"
                  type="text"
                  value={tubeInput}
                  onChange={(e) => {
                    setTubeInput(e.target.value);
                  }}
                  placeholder="Enter s07 or SPEC-0427-07"
                  className="min-h-[52px] flex-1 rounded-[14px] border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    openSampleFromTubeQuery(tubeInput);
                  }}
                  className="bp-phone-btn bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--on-accent)]"
                >
                  Open
                </button>
              </div>
              {tubeScanError && (
                <p role="alert" className="text-xs text-[var(--error)]">
                  {tubeScanError}
                </p>
              )}
            </section>
          )}

          {section === "files" && (
            <section aria-label="Shared files" className="space-y-3">
              {DEMO_SHARED_FILES.map((file) => (
                <div key={file.name} className="bp-card flex items-center justify-between gap-3">
                  <div>
                    <div className="font-mono text-xs font-semibold text-[var(--text)]">
                      {file.name}
                    </div>
                    <div className="bp-tabular text-xs text-[var(--muted)]">
                      {file.size}, updated {file.updated}
                    </div>
                  </div>
                  <StatusBadge status="done" labelOverride="Shared" />
                </div>
              ))}
            </section>
          )}

          {section === "runs" && (
            <>
              <nav aria-label="Phone flow steps" className="grid grid-cols-4 gap-1.5 text-xs">
                {(
                  [
                    ["runs", "1. Runs"],
                    ["samples", "2. Samples"],
                    ["log", "3. Log"],
                    ["laptop", "4. Laptop"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-current={stage === key ? "step" : undefined}
                    onClick={() => {
                      setStage(key);
                    }}
                    className={`bp-phone-btn px-1 text-center font-medium ${
                      stage === key
                        ? "bg-[var(--accent)] text-[var(--on-accent)]"
                        : "border border-[var(--border)] bg-[var(--card)] text-[var(--muted)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </nav>

              {stage === "runs" && (
                <section aria-label="Runs list" className="space-y-3">
                  {DEMO_RUNS.map((run) => (
                    <button
                      key={run.runId}
                      type="button"
                      onClick={() => {
                        const defSample = getDefaultSample(run);
                        setSelectedRunId(run.runId);
                        setSelectedSampleRef(defSample.ref);
                        setSelectedStep(defSample.currentStep);
                        setStage("samples");
                      }}
                      className={`bp-card bp-phone-btn bp-tabular flex w-full items-center justify-between gap-3 text-left ${
                        run.status === "failed" ? "border-l-[3px] border-l-[var(--error)]" : ""
                      }`}
                    >
                      <div>
                        <div className="font-semibold text-[var(--text)]">{run.runId}</div>
                        <div className="text-xs text-[var(--muted)]">
                          {run.title}, {run.counts.total} samples
                        </div>
                      </div>
                      <StatusBadge status={run.status} />
                    </button>
                  ))}
                </section>
              )}

              {stage === "samples" && (
                <section aria-label="Sample list" className="space-y-2.5">
                  {sortedSamples.map((sample) => (
                    <button
                      key={sample.ref}
                      type="button"
                      onClick={() => {
                        setSelectedSampleRef(sample.ref);
                        setSelectedStep(sample.currentStep);
                        setStage("log");
                      }}
                      className={`bp-card bp-phone-btn flex w-full items-center justify-between gap-3 text-left ${
                        sample.status === "failed" ? "border-l-[3px] border-l-[var(--error)]" : ""
                      }`}
                    >
                      <div>
                        <div className="font-semibold text-[var(--text)]">{sample.displayName}</div>
                        <div className="text-xs text-[var(--muted)]">
                          <SampleLabel sample={sample} isRevealed={guard.isRevealed} />{" "}
                          <span>
                            (
                            {PIPELINE_STAGES[sample.currentStep - 1] ??
                              `Step ${String(sample.currentStep)}`}
                            )
                          </span>
                        </div>
                      </div>
                      <StatusBadge status={sample.status} />
                    </button>
                  ))}
                </section>
              )}

              {stage === "log" && (
                <section aria-label="Sample log" className="space-y-4">
                  <div className="bp-card space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[var(--text)]">
                          {activeRun.runId} {activeSample.displayName}
                        </div>
                        <div className="text-xs text-[var(--muted)]">
                          Label <SampleLabel sample={activeSample} isRevealed={guard.isRevealed} /> (
                          {activeStepObj?.name ?? "Stage"})
                        </div>
                      </div>
                      <StatusBadge status={activeSample.status} />
                    </div>
                    <div className="font-mono overflow-x-auto rounded-[10px] border border-[var(--border)] bg-[var(--bg)] p-3 text-xs leading-relaxed">
                      {(activeStepObj?.logs ?? []).map((line, idx) => {
                        const isErrorLine = line.includes("ERROR:");
                        return (
                          <div
                            key={idx}
                            className={`flex gap-2 px-1 py-0.5 ${
                              isErrorLine
                                ? "border-l-2 border-[var(--error)] text-[var(--error)]"
                                : "text-[var(--text)]"
                            }`}
                          >
                            <span className="bp-tabular select-none text-[var(--muted)]">
                              {String(idx + 1).padStart(2, "0")}
                            </span>
                            <span className="whitespace-pre-wrap break-all">{line}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setStage("laptop");
                    }}
                    className="bp-phone-btn w-full bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--on-accent)]"
                  >
                    Choose laptop
                  </button>
                </section>
              )}

              {stage === "laptop" && (
                <section aria-label="Choose laptop" className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-[var(--text)]">Your laptops</h2>
                    <button
                      type="button"
                      onClick={refreshDevices}
                      className="bp-btn border border-[var(--border)] bg-[var(--card)] px-3 text-xs text-[var(--text)]"
                    >
                      Refresh
                    </button>
                  </div>

                  {devicesLoading ? (
                    <p role="status" className="bp-card text-xs text-[var(--muted)]">
                      Loading laptops...
                    </p>
                  ) : devices.length === 0 ? (
                    <p role="status" className="bp-card text-xs text-[var(--muted)]">
                      No laptops online yet. Open /laptop and sign in as {userId}.
                    </p>
                  ) : (
                    <div role="radiogroup" aria-label="Available laptops" className="space-y-2.5">
                      {devices.map((device) => {
                        const isSelected = selectedDeviceId === device.id;
                        return (
                          <button
                            key={device.id}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            onClick={() => {
                              setSelectedDeviceId(device.id);
                              setHandoffError(null);
                            }}
                            className={`bp-card bp-phone-btn flex w-full items-center justify-between text-left ${
                              isSelected
                                ? "border-[var(--accent)] outline-2 outline-[var(--accent)]"
                                : ""
                            }`}
                          >
                            <div>
                              <div className="font-semibold text-[var(--text)]">{device.label}</div>
                              <div className="text-xs text-[var(--muted)]">
                                {formatLastSeen(device)}
                              </div>
                            </div>
                            <StatusBadge
                              status={device.activeNow ? "done" : "queued"}
                              labelOverride={device.activeNow ? "Active now" : "Offline"}
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={sending || !chosenDevice}
                    onClick={handleSendToChosenLaptop}
                    className="bp-phone-btn w-full bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-50"
                  >
                    {sending
                      ? "Sending..."
                      : chosenDevice
                        ? `Send to ${chosenDevice.label}`
                        : "Choose a laptop to send"}
                  </button>

                  {pendingHandoffId && (
                    <button
                      type="button"
                      disabled={sending}
                      onClick={handleCancelHandoff}
                      className="bp-phone-btn w-full border border-[var(--border)] bg-[var(--card)] px-4 text-sm font-semibold text-[var(--text)]"
                    >
                      Cancel handoff
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setScanOpen((prev) => !prev);
                      setReceivePreview(null);
                    }}
                    className="bp-phone-btn w-full border border-[var(--border)] bg-[var(--card)] px-4 text-sm font-semibold text-[var(--text)]"
                  >
                    {scanOpen ? "Close shared PC scan" : "Scan shared PC"}
                  </button>

                  {scanOpen && (
                    <div className="bp-card space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[var(--text)]">
                          Send to shared PC
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setCameraActive((prev) => !prev);
                          }}
                          className="bp-btn border border-[var(--border)] px-3 text-xs text-[var(--text)]"
                        >
                          {cameraActive ? "Stop camera" : "Use camera"}
                        </button>
                      </div>
                      {cameraActive && (
                        <div id="benchpass-qr-reader" className="overflow-hidden rounded-lg" />
                      )}
                      <div className="flex gap-2">
                        <label className="sr-only" htmlFor="receive-code-input">
                          Receive QR code
                        </label>
                        <input
                          id="receive-code-input"
                          type="text"
                          value={manualCode}
                          onChange={(e) => {
                            setManualCode(e.target.value);
                          }}
                          placeholder="Paste shared PC code"
                          className="min-h-[52px] flex-1 rounded-[14px] border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)]"
                        />
                        <button
                          type="button"
                          onClick={handlePreviewCode}
                          className="bp-phone-btn border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)]"
                        >
                          Check
                        </button>
                      </div>
                      {receivePreview && (
                        <div className="space-y-2 rounded-[10px] border border-[var(--accent)] p-3 text-xs">
                          <p>
                            Target <strong>{receivePreview.pcLabel}</strong>
                          </p>
                          <p>
                            Match code{" "}
                            <strong className="font-mono text-base">
                              {receivePreview.matchCode}
                            </strong>
                          </p>
                          <button
                            type="button"
                            disabled={sending}
                            onClick={handleConfirmSendToPc}
                            className="bp-phone-btn w-full bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--on-accent)]"
                          >
                            Confirm and send
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {handoffStatus && (
                    <p
                      role="status"
                      aria-live="polite"
                      className="bp-card text-xs text-[var(--success)]"
                    >
                      {handoffStatus}
                    </p>
                  )}
                  {handoffError && (
                    <p
                      role="alert"
                      className="bp-card border-[var(--error)] text-xs text-[var(--error)]"
                    >
                      {handoffError}
                    </p>
                  )}
                </section>
              )}
            </>
          )}
        </main>
      )}
    </div>
  );
}
