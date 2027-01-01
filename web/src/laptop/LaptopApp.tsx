import { useCallback, useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { useSearchParams } from "react-router-dom";
import {
  DEMO_RUNS,
  PIPELINE_STAGES,
  type Place,
  type RunRecord,
  type RunSample,
} from "@benchpass/shared";
import {
  HandoffBanner,
  HiddenPrivacyScreen,
  PrivacyControls,
  SampleLabel,
  SessionBar,
  StatusBadge,
  ThemeToggle,
  connectRelayWs,
  createReceiveCode,
  deleteDevice,
  getSessionUser,
  getVapidPublicKey,
  listDevices,
  loginDemo,
  logoutDemo,
  redeemHandoff,
  registerLaptopPresence,
  subscribeDevice,
  urlBase64ToUint8Array,
  useOnlineStatus,
  usePrivacyGuard,
  type DeviceInfo,
  type ReceiveCodeInfo,
} from "../shared/index.js";

const SHARED_PC_IDLE_MS = 5 * 60 * 1000;

type SidebarSection = "Get started" | "Workspaces" | "Pipelines" | "Jobs" | "Reports";
type RunTab = "Steps" | "Files" | "Inputs" | "Tasks" | "Cost" | "Batch logs";

const RUN_TABS: readonly RunTab[] = ["Steps", "Files", "Inputs", "Tasks", "Cost", "Batch logs"];

function SidebarIcon({ section }: { readonly section: SidebarSection }) {
  switch (section) {
    case "Get started":
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <path
            d="M8 2.5 13 6v7.5H9.5V9.5h-3v4H3V6l5-3.5Z"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "Workspaces":
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.5" />
          <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.5" />
          <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.5" />
          <rect x="9" y="9" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case "Pipelines":
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <circle cx="3.5" cy="4" r="1.5" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="12.5" cy="8" r="1.5" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="3.5" cy="12" r="1.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M5 4h3.5a2 2 0 0 1 2 2v2M5 12h3.5a2 2 0 0 0 2-2V8" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case "Jobs":
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <path d="M3 4.5h10M3 8h10M3 11.5h6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "Reports":
      return (
        <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
          <path d="M3.5 13V7.5M8 13V3.5M12.5 13V5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
  }
}

function HandoffSignalIllustration() {
  return (
    <svg viewBox="0 0 220 64" className="h-14 w-52 text-[var(--accent)]" fill="none" aria-hidden="true">
      <rect x="6" y="10" width="32" height="44" rx="6" stroke="var(--border)" strokeWidth="1.75" fill="var(--bg)" />
      <line x1="16" y1="46" x2="28" y2="46" stroke="var(--muted)" strokeWidth="1.75" strokeLinecap="round" />
      <path d="M48 32h48" stroke="var(--border)" strokeWidth="1.75" strokeDasharray="4 4" />
      <circle cx="110" cy="32" r="14" stroke="currentColor" strokeWidth="1.75" fill="var(--bg)" />
      <path d="M105 32h10m0 0-3.5-3.5M115 32l-3.5 3.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M130 32h38" stroke="var(--border)" strokeWidth="1.75" strokeDasharray="4 4" />
      <rect x="174" y="12" width="40" height="32" rx="5" stroke="currentColor" strokeWidth="1.75" fill="var(--bg)" />
      <line x1="168" y1="48" x2="218" y2="48" stroke="var(--border)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function getOrCreateLaptopIdentity(): { readonly id: string; readonly label: string } {
  if (typeof window === "undefined") {
    return { id: "bench-laptop-local", label: "Bench laptop" };
  }
  const existingId = window.localStorage.getItem("bp_laptop_id");
  const existingLabel = window.localStorage.getItem("bp_laptop_label");
  if (existingId && existingLabel) {
    return { id: existingId, label: existingLabel };
  }
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `laptop-${String(Date.now())}`;
  const label = "Bench laptop";
  window.localStorage.setItem("bp_laptop_id", id);
  window.localStorage.setItem("bp_laptop_label", label);
  return { id, label };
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

export function LaptopApp() {
  const guard = usePrivacyGuard();
  const isOnline = useOnlineStatus();
  const [searchParams, setSearchParams] = useSearchParams();
  const [laptopIdentity] = useState(getOrCreateLaptopIdentity);

  const [userId, setUserId] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [pendingBanner, setPendingBanner] = useState<{ id: string; expiresAt: number } | null>(
    null,
  );
  const [redeeming, setRedeeming] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  // Only populated after a handoff is sent from the phone and continued on this laptop
  const [receivedRunIds, setReceivedRunIds] = useState<readonly string[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [selectedSampleRef, setSelectedSampleRef] = useState<string | null>(null);
  const [selectedStep, setSelectedStep] = useState<number>(1);
  const [continuedNote, setContinuedNote] = useState<string | null>(null);

  const [activeSidebar, setActiveSidebar] = useState<SidebarSection>("Jobs");
  const [activeTab, setActiveTab] = useState<RunTab>("Batch logs");
  const [confirmRepeatOpen, setConfirmRepeatOpen] = useState(false);
  const [repeatedRunIds, setRepeatedRunIds] = useState<Record<string, boolean>>({});

  const [sharedPcMode, setSharedPcMode] = useState(false);
  const [receiveQr, setReceiveQr] = useState<ReceiveCodeInfo | null>(null);
  const [idleNotice, setIdleNotice] = useState<string | null>(null);

  const [devices, setDevices] = useState<readonly DeviceInfo[]>([]);
  const [pushStatus, setPushStatus] = useState<string | null>(null);

  const applyRestoredPlace = useCallback((place: Place): void => {
    const targetRun = DEMO_RUNS.find((r) => r.runId === place.runId);
    if (!targetRun) {
      return;
    }
    setActiveSidebar("Jobs");
    setActiveRunId(targetRun.runId);
    setReceivedRunIds((prev) =>
      prev.includes(targetRun.runId) ? prev : [targetRun.runId, ...prev],
    );
    setActiveTab("Batch logs");

    if (place.sampleRef) {
      const targetSample = targetRun.samples.find((s) => s.ref === place.sampleRef);
      if (targetSample) {
        setSelectedSampleRef(targetSample.ref);
        const step = place.step ?? targetSample.currentStep;
        setSelectedStep(step);
        setContinuedNote(
          `${targetSample.displayName} at ${PIPELINE_STAGES[step - 1] ?? `step ${String(step)}`} opened on Batch logs.`,
        );
        return;
      }
    }

    const fallbackSample = getDefaultSample(targetRun);
    setSelectedSampleRef(fallbackSample.ref);
    setSelectedStep(place.step ?? fallbackSample.currentStep);
    setContinuedNote(`${fallbackSample.displayName} opened on Batch logs.`);
  }, []);

  useEffect(() => {
    void getSessionUser().then((user) => {
      setUserId(user);
    });
  }, []);

  useEffect(() => {
    const handoffId = searchParams.get("handoffId");
    if (!handoffId || !userId) {
      return;
    }
    setSearchParams({}, { replace: true });
    void redeemHandoff(handoffId, laptopIdentity.id)
      .then((redeemed) => {
        applyRestoredPlace(redeemed.place);
      })
      .catch((err: unknown) => {
        setBannerError(err instanceof Error ? err.message : "Could not open handoff.");
      });
  }, [applyRestoredPlace, laptopIdentity.id, searchParams, setSearchParams, userId]);

  useEffect(() => {
    if (!userId) {
      setWsConnected(false);
      setPendingBanner(null);
      setDevices([]);
      return;
    }

    void registerLaptopPresence(laptopIdentity.id, laptopIdentity.label)
      .then(() => listDevices())
      .then((list) => {
        setDevices(list);
      })
      .catch(() => undefined);

    const handleWsStatus = (connected: boolean): void => {
      setWsConnected(connected);
      if (connected) {
        void listDevices()
          .then((list) => {
            setDevices(list);
          })
          .catch(() => undefined);
      }
    };

    return connectRelayWs(
      (event) => {
        if (event.type === "handoff_ready") {
          setBannerError(null);
          setPendingBanner({ id: event.id, expiresAt: event.expiresAt });
        } else {
          setPendingBanner((current) => (current?.id === event.id ? null : current));
        }
      },
      handleWsStatus,
      laptopIdentity.id,
    );
  }, [laptopIdentity.id, laptopIdentity.label, userId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setPendingBanner(null);
        setConfirmRepeatOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  useEffect(() => {
    if (!sharedPcMode || !userId) {
      return;
    }

    let timerId: number | undefined;
    const resetTimer = (): void => {
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
      timerId = window.setTimeout(() => {
        void logoutDemo().finally(() => {
          setUserId(null);
          setActiveRunId(null);
          setReceivedRunIds([]);
          setSelectedSampleRef(null);
          setContinuedNote(null);
          setReceiveQr(null);
          setPendingBanner(null);
          setIdleNotice("Signed out after 5 minutes of inactivity on shared PC.");
        });
      }, SHARED_PC_IDLE_MS);
    };

    resetTimer();
    const events: readonly (keyof WindowEventMap)[] = [
      "pointerdown",
      "keydown",
      "scroll",
      "mousemove",
    ];
    for (const evt of events) {
      window.addEventListener(evt, resetTimer, { passive: true });
    }

    return () => {
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
      for (const evt of events) {
        window.removeEventListener(evt, resetTimer);
      }
    };
  }, [sharedPcMode, userId]);

  const activeRun = activeRunId ? (DEMO_RUNS.find((r) => r.runId === activeRunId) ?? null) : null;
  const isRepeated = activeRun ? Boolean(repeatedRunIds[activeRun.runId]) : false;
  const sortedSamples = useMemo(
    () => (activeRun ? sortSamplesFailedFirst(activeRun.samples) : []),
    [activeRun],
  );
  const activeSample = activeRun
    ? (activeRun.samples.find((s) => s.ref === selectedSampleRef) ?? getDefaultSample(activeRun))
    : null;
  const activeStepObj = activeSample
    ? (activeSample.steps.find((s) => s.step === selectedStep) ?? activeSample.steps[0])
    : undefined;

  const handleContinue = (): void => {
    if (!pendingBanner) {
      return;
    }
    setRedeeming(true);
    setBannerError(null);
    void redeemHandoff(pendingBanner.id, laptopIdentity.id)
      .then((redeemed) => {
        applyRestoredPlace(redeemed.place);
        setPendingBanner(null);
        setReceiveQr(null);
      })
      .catch((err: unknown) => {
        setBannerError(err instanceof Error ? err.message : "Could not open handoff.");
        setPendingBanner(null);
      })
      .finally(() => {
        setRedeeming(false);
      });
  };

  const handleLogin = async (username: string): Promise<void> => {
    const loggedInUser = await loginDemo(username);
    setUserId(loggedInUser);
    setBannerError(null);
    setIdleNotice(null);
  };

  const handleLogout = async (): Promise<void> => {
    await logoutDemo();
    setUserId(null);
    setActiveRunId(null);
    setReceivedRunIds([]);
    setSelectedSampleRef(null);
    setContinuedNote(null);
    setPendingBanner(null);
    setReceiveQr(null);
  };

  const handleShowReceiveQr = (): void => {
    setBannerError(null);
    void createReceiveCode(laptopIdentity.label)
      .then((info) => {
        setReceiveQr(info);
      })
      .catch((err: unknown) => {
        setBannerError(err instanceof Error ? err.message : "Could not create receive QR.");
      });
  };

  const handleEnableNotifications = (): void => {
    if (sharedPcMode) {
      return;
    }
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      setPushStatus("Notifications are not supported in this browser; toast remains active.");
      return;
    }

    setPushStatus("Requesting permission...");
    void Notification.requestPermission()
      .then(async (permission) => {
        if (permission !== "granted") {
          setPushStatus("Permission denied. The in-app toast remains active.");
          return;
        }
        const registration = await navigator.serviceWorker.register("/sw.js");
        const publicKey = await getVapidPublicKey();
        const subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        });
        const device = await subscribeDevice(laptopIdentity.label, subscription.toJSON());
        setDevices((prev) => [device, ...prev.filter((d) => d.id !== device.id)]);
        setPushStatus("Notifications enabled on this laptop.");
      })
      .catch((err: unknown) => {
        setPushStatus(
          err instanceof Error ? err.message : "Could not enable notifications; toast active.",
        );
      });
  };

  const renderSidebarItem = (label: SidebarSection, indent = false) => {
    const isActive = activeSidebar === label;
    return (
      <button
        key={label}
        type="button"
        onClick={() => {
          setActiveSidebar(label);
        }}
        className={`flex min-h-[40px] w-full items-center gap-2.5 border-l-[3px] px-3 text-left text-sm transition-colors ${
          indent ? "pl-5" : ""
        } ${
          isActive
            ? "border-[var(--accent)] bg-[var(--card)] font-medium text-[var(--text)]"
            : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
        }`}
      >
        <SidebarIcon section={label} />
        <span>{label}</span>
      </button>
    );
  };

  const receivedRuns = DEMO_RUNS.filter((r) => receivedRunIds.includes(r.runId));

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Fixed 210px sidebar */}
      <aside
        aria-label="Primary navigation"
        className="flex h-screen w-[210px] shrink-0 flex-col justify-between overflow-y-auto border-r border-[var(--border)] bg-[var(--sidebar)] py-5"
      >
        <div>
          <div className="px-4 pb-5">
            <div className="text-base font-semibold text-[var(--text)]">BenchPass</div>
            <div className="mt-0.5 text-xs text-[var(--muted)]">{laptopIdentity.label}</div>
          </div>

          <nav className="space-y-1">
            {renderSidebarItem("Get started")}
            {renderSidebarItem("Workspaces")}
            <div className="pt-4">
              <div className="px-3 pb-1.5 text-xs font-medium text-[var(--muted)]">Library</div>
              {renderSidebarItem("Pipelines", true)}
              {renderSidebarItem("Jobs", true)}
              {renderSidebarItem("Reports", true)}
            </div>
          </nav>
        </div>

        <div className="space-y-2 border-t border-[var(--border)] px-3 pt-4">
          <div className="text-xs font-medium text-[var(--muted)]">Recent runs</div>
          {!userId ? (
            <p className="text-xs text-[var(--muted)]">Sign in to view</p>
          ) : receivedRuns.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">No handoffs yet</p>
          ) : (
            receivedRuns.map((run) => (
              <button
                key={run.runId}
                type="button"
                onClick={() => {
                  setActiveRunId(run.runId);
                  setActiveSidebar("Jobs");
                }}
                className={`bp-btn bp-tabular flex w-full items-center justify-between border px-2.5 text-xs ${
                  run.runId === activeRun?.runId
                    ? "border-[var(--accent)] bg-[var(--card)] font-medium text-[var(--text)]"
                    : "border-[var(--border)] bg-transparent text-[var(--muted)]"
                }`}
              >
                <span>{run.runId}</span>
                <span className="text-[11px]">
                  {run.counts.failed > 0 ? `${String(run.counts.failed)} failed` : "OK"}
                </span>
              </button>
            ))
          )}
        </div>
      </aside>

      {/* Scrollable main pane */}
      <div className="min-w-0 flex-1 overflow-y-auto">
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--bg)] px-[28px] py-3">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs text-[var(--muted)]">
            <span>Library</span>
            <span aria-hidden="true">/</span>
            <span>{activeSidebar}</span>
            {userId && activeRun && !guard.isHidden && (
              <>
                <span aria-hidden="true">/</span>
                <span className="font-medium text-[var(--text)]">{activeRun.runId}</span>
              </>
            )}
            {userId && (
              <span className="ml-2 rounded-full border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--muted)]">
                {wsConnected ? "Live" : "Reconnecting"}
              </span>
            )}
          </nav>

          <div className="flex flex-wrap items-center gap-2">
            <ThemeToggle />
            <SessionBar userId={userId} onLogin={handleLogin} onLogout={handleLogout} />
            {userId && activeRun && <PrivacyControls guard={guard} />}
          </div>
        </header>

        <main className="mx-auto max-w-[1100px] space-y-[18px] p-[28px]">
          {!isOnline && (
            <p role="alert" className="bp-card border-[var(--running)] text-xs text-[var(--running)]">
              Offline: live handoffs are paused until your network connection returns.
            </p>
          )}

          {idleNotice && (
            <p role="status" className="bp-card text-xs text-[var(--running)]">
              {idleNotice}
            </p>
          )}

          {bannerError && (
            <p role="alert" className="bp-card border-[var(--error)] text-xs text-[var(--error)]">
              {bannerError}
            </p>
          )}

          {!userId ? (
            <section
              aria-label="Sign in required"
              className="bp-card mx-auto mt-8 flex max-w-lg flex-col items-center space-y-4 py-10 text-center"
            >
              <HandoffSignalIllustration />
              <div className="space-y-1.5">
                <h1 className="text-[24px] font-semibold text-[var(--text)]">
                  Sign in to BenchPass
                </h1>
                <p className="text-sm text-[var(--muted)]">
                  Genomics runs and sample details stay hidden until you sign in with your account.
                </p>
              </div>
              <SessionBar userId={userId} onLogin={handleLogin} onLogout={handleLogout} />
            </section>
          ) : guard.isHidden ? (
            <HiddenPrivacyScreen onResume={guard.resume} />
          ) : activeSidebar === "Get started" ? (
            <section aria-label="Get started" className="space-y-[18px]">
              <div>
                <h1 className="text-[24px] font-semibold tracking-tight text-[var(--text)]">
                  Get started with BenchPass
                </h1>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Synthetic demo guide for continuing genomics runs from phone to laptop.
                </p>
              </div>
              <div className="grid gap-[18px] md:grid-cols-2">
                <div className="bp-card space-y-2">
                  <h2 className="text-sm font-semibold text-[var(--text)]">
                    1. Send to my laptop
                  </h2>
                  <p className="text-xs text-[var(--muted)]">
                    Open /phone, sign in as the same user, inspect Sample 07 logs, choose{" "}
                    <strong className="text-[var(--text)]">{laptopIdentity.label}</strong>, and tap
                    Send.
                  </p>
                </div>
                <div className="bp-card space-y-2">
                  <h2 className="text-sm font-semibold text-[var(--text)]">
                    2. Scan on a shared bench PC
                  </h2>
                  <p className="text-xs text-[var(--muted)]">
                    Enable Shared PC above, click Show receive QR, and confirm the 4-digit match
                    code on your phone. Unchecking Shared PC or signing out clears the run.
                  </p>
                </div>
              </div>
            </section>
          ) : activeSidebar === "Workspaces" ? (
            <section aria-label="Workspaces" className="space-y-[18px]">
              <div>
                <h1 className="text-[24px] font-semibold tracking-tight text-[var(--text)]">
                  Workspaces
                </h1>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Made-up lab workspaces for prototype organization.
                </p>
              </div>
              <div className="grid gap-[18px] md:grid-cols-3">
                {[
                  {
                    name: "Clinical Exome Lab",
                    members: "8 members",
                    instruments: "2 sequencers",
                    status: "done" as const,
                    statusLabel: "Active",
                  },
                  {
                    name: "RNA-Seq Core",
                    members: "5 members",
                    instruments: "1 sequencer",
                    status: "running" as const,
                    statusLabel: "Running",
                  },
                  {
                    name: "Amplicon Validation",
                    members: "4 members",
                    instruments: "1 bench unit",
                    status: "queued" as const,
                    statusLabel: "Idle",
                  },
                ].map((ws) => (
                  <div key={ws.name} className="bp-card space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-[var(--text)]">{ws.name}</h2>
                      <StatusBadge status={ws.status} labelOverride={ws.statusLabel} />
                    </div>
                    <p className="text-xs text-[var(--muted)]">
                      {ws.members}, {ws.instruments}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          ) : activeSidebar === "Pipelines" ? (
            <section aria-label="Pipelines" className="space-y-[18px]">
              <div>
                <h1 className="text-[24px] font-semibold tracking-tight text-[var(--text)]">
                  Pipelines
                </h1>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Synthetic 4-stage genomics workflows configured in this prototype.
                </p>
              </div>
              <div className="space-y-3">
                {[
                  {
                    name: "germline-wes v2.4",
                    desc: "Whole-exome QC, BWA-MEM2 alignment, haplotype variant calling, annotation.",
                    runtime: "42m avg",
                  },
                  {
                    name: "rnaseq-quant v1.9",
                    desc: "Read QC, splice-aware alignment, transcript quantification, summary report.",
                    runtime: "28m avg",
                  },
                  {
                    name: "amplicon-var v3.1",
                    desc: "Targeted panel QC, primer trim alignment, somatic variant call, annotation.",
                    runtime: "14m avg",
                  },
                ].map((pipe) => (
                  <div
                    key={pipe.name}
                    className="bp-card flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <h2 className="font-mono text-sm font-semibold text-[var(--text)]">
                        {pipe.name}
                      </h2>
                      <p className="text-xs text-[var(--muted)]">{pipe.desc}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {PIPELINE_STAGES.map((stage) => (
                        <span
                          key={stage}
                          className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-0.5 text-xs text-[var(--muted)]"
                        >
                          {stage}
                        </span>
                      ))}
                      <span className="bp-tabular text-xs font-medium text-[var(--text)]">
                        {pipe.runtime}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : activeSidebar === "Reports" ? (
            <section aria-label="Reports" className="space-y-[18px]">
              <div>
                <h1 className="text-[24px] font-semibold tracking-tight text-[var(--text)]">
                  Reports
                </h1>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Synthetic QC and handoff summary reports (no real patient or BioLab data).
                </p>
              </div>
              {receivedRuns.length === 0 ? (
                <div className="bp-card text-xs text-[var(--muted)]">
                  No handed-off run reports yet. Send a run from /phone to view its summary here.
                </div>
              ) : (
                <div className="space-y-3">
                  {receivedRuns.map((run) => (
                    <div
                      key={run.runId}
                      className="bp-card bp-tabular flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <h2 className="text-sm font-semibold text-[var(--text)]">
                          {run.runId} — {run.title}
                        </h2>
                        <p className="text-xs text-[var(--muted)]">
                          {run.counts.done} succeeded, {run.counts.failed} failed ({run.pipeline})
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveRunId(run.runId);
                          setActiveSidebar("Jobs");
                        }}
                        className="bp-btn border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-medium text-[var(--text)]"
                      >
                        Open in Jobs
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : !activeRun || !activeSample ? (
            <div className="space-y-[18px]">
              <section
                aria-label="Waiting for handoff"
                className="bp-card flex flex-col items-center space-y-4 py-10 text-center"
              >
                <HandoffSignalIllustration />
                <div className="space-y-1.5">
                  <h1 className="text-[24px] font-semibold text-[var(--text)]">
                    Ready on {laptopIdentity.label}
                  </h1>
                  <p className="max-w-md text-sm text-[var(--muted)]">
                    Open BenchPass on your phone, choose a failed run and sample, and send it to{" "}
                    <strong className="text-[var(--text)]">{laptopIdentity.label}</strong>. Nothing
                    opens here until you send and confirm it.
                  </p>
                </div>
                <StatusBadge
                  status={wsConnected ? "done" : "queued"}
                  labelOverride={wsConnected ? "Active now" : "Connecting"}
                />
              </section>

              {sharedPcMode ? (
                <section aria-label="Shared PC receive QR" className="bp-card space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-[var(--text)]">
                        Shared PC receive QR
                      </h2>
                      <p className="text-xs text-[var(--muted)]">
                        Notifications disabled on shared PCs. Signs out after 5 idle minutes.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleShowReceiveQr}
                      className="bp-btn bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--on-accent)]"
                    >
                      Show receive QR
                    </button>
                  </div>
                  {receiveQr && (
                    <div className="flex flex-wrap items-center gap-4 rounded-[10px] border border-[var(--border)] bg-[var(--bg)] p-4">
                      <div className="rounded-lg bg-white p-2">
                        <QRCodeSVG value={receiveQr.code} size={120} />
                      </div>
                      <div className="space-y-1 text-xs">
                        <p className="text-[var(--muted)]">
                          Match code{" "}
                          <strong className="font-mono text-lg tracking-widest text-[var(--accent)]">
                            {receiveQr.matchCode}
                          </strong>
                        </p>
                        <p className="select-all font-mono text-[11px] text-[var(--muted)]">
                          {receiveQr.code}
                        </p>
                      </div>
                    </div>
                  )}
                </section>
              ) : (
                <section aria-label="Laptop notifications" className="bp-card space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-[var(--text)]">
                        Desktop notifications
                      </h2>
                      <p className="text-xs text-[var(--muted)]">
                        Optional Web Push fallback when this tab is in the background.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleEnableNotifications}
                      className="bp-btn border border-[var(--border)] bg-[var(--bg)] px-3.5 text-xs font-semibold text-[var(--text)]"
                    >
                      Enable notifications
                    </button>
                  </div>
                  {pushStatus && (
                    <p role="status" className="text-xs text-[var(--muted)]">
                      {pushStatus}
                    </p>
                  )}
                  {devices.length > 0 && (
                    <ul className="space-y-1 pt-1 text-xs text-[var(--muted)]">
                      {devices.map((device) => (
                        <li key={device.id} className="flex items-center justify-between">
                          <span>
                            {device.label} ({device.activeNow ? "Active now" : "Offline"})
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void deleteDevice(device.id).then(() => {
                                setDevices((prev) => prev.filter((d) => d.id !== device.id));
                              });
                            }}
                            className="text-[var(--error)] hover:underline"
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>
          ) : (
            <>
              {/* Title + Repeat run */}
              <div className="flex flex-wrap items-center justify-between gap-[18px]">
                <div>
                  <h1 className="text-[24px] font-semibold tracking-tight text-[var(--text)]">
                    {activeRun.runId} — {activeRun.title}
                  </h1>
                  <p className="bp-tabular mt-1 text-xs text-[var(--muted)]">
                    {activeRun.pipeline}, {activeRun.counts.total} samples
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {activeRun.counts.failed > 0 && !isRepeated && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmRepeatOpen(true);
                      }}
                      className="bp-btn bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--on-accent)]"
                    >
                      Repeat run
                    </button>
                  )}
                </div>
              </div>

              {confirmRepeatOpen && (
                <section
                  aria-label="Confirm repeat run"
                  className="bp-card flex flex-wrap items-center justify-between gap-3 border-[var(--accent)]"
                >
                  <p className="text-sm text-[var(--text)]">
                    Repeat <strong>{activeRun.runId}</strong> from failed step{" "}
                    <strong>
                      {PIPELINE_STAGES[activeSample.currentStep - 1] ??
                        `step ${String(activeSample.currentStep)}`}
                    </strong>
                    ?
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRepeatedRunIds((prev) => ({ ...prev, [activeRun.runId]: true }));
                        setConfirmRepeatOpen(false);
                      }}
                      className="bp-btn bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--on-accent)]"
                    >
                      Confirm repeat
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmRepeatOpen(false);
                      }}
                      className="bp-btn border border-[var(--border)] bg-transparent px-3.5 text-xs text-[var(--muted)]"
                    >
                      Cancel
                    </button>
                  </div>
                </section>
              )}

              {/* Expressive Pipeline Stage Strip (the focal visual moment) */}
              <section aria-label="Pipeline stage progress" className="bp-card">
                <div className="grid gap-3 sm:grid-cols-4">
                  {PIPELINE_STAGES.map((stageName, idx) => {
                    const stageStep = idx + 1;
                    const failedAtStage = activeRun.samples.filter(
                      (s) => s.status === "failed" && s.currentStep === stageStep,
                    ).length;
                    const stageStatus = isRepeated && stageStep >= activeSample.currentStep
                      ? "running"
                      : failedAtStage > 0
                        ? "failed"
                        : stageStep < activeSample.currentStep || activeRun.counts.failed === 0
                          ? "done"
                          : "queued";
                    return (
                      <div
                        key={stageName}
                        className={`rounded-[10px] border p-3 ${
                          failedAtStage > 0 && !isRepeated
                            ? "border-[var(--error)] bg-[var(--bg)]"
                            : "border-[var(--border)] bg-[var(--bg)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--text)]">
                            {stageStep}. {stageName}
                          </span>
                          <StatusBadge status={stageStatus} />
                        </div>
                        <p className="bp-tabular mt-2 text-xs text-[var(--muted)]">
                          {failedAtStage > 0 && !isRepeated
                            ? `${String(failedAtStage)} sample failed`
                            : `${String(activeRun.counts.total)} samples`}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* 3 Summary Cards */}
              <section aria-label="Run summary" className="grid gap-[18px] sm:grid-cols-3">
                <div className="bp-card">
                  <div className="text-xs text-[var(--muted)]">Succeeded</div>
                  <div className="bp-tabular mt-1 text-2xl font-semibold text-[var(--success)]">
                    {activeRun.counts.done} succeeded
                  </div>
                </div>
                <div className="bp-card">
                  <div className="text-xs text-[var(--muted)]">Failed</div>
                  <div className="bp-tabular mt-1 text-2xl font-semibold text-[var(--error)]">
                    {activeRun.counts.failed} failed
                  </div>
                </div>
                <div className="bp-card">
                  <div className="text-xs text-[var(--muted)]">Run status</div>
                  <div className="mt-2">
                    <StatusBadge
                      status={
                        isRepeated
                          ? "running"
                          : activeRun.status === "failed"
                            ? "failed"
                            : activeRun.status
                      }
                      labelOverride={
                        isRepeated
                          ? `Repeating from ${PIPELINE_STAGES[activeSample.currentStep - 1] ?? "failed step"}`
                          : activeRun.status === "failed"
                            ? "Finished with failures"
                            : activeRun.status === "running"
                              ? "Running"
                              : "Succeeded"
                      }
                    />
                  </div>
                </div>
              </section>

              {/* Continued from your phone + What to do next */}
              <section className="grid gap-[18px] md:grid-cols-2">
                <div className="bp-card space-y-1.5 border-l-[3px] border-l-[var(--accent)]">
                  <h2 className="text-sm font-semibold text-[var(--text)]">
                    Continued from your phone
                  </h2>
                  <p className="text-xs text-[var(--muted)]">
                    {continuedNote ?? "Handed off directly to this laptop."}
                  </p>
                </div>
                <div className="bp-card space-y-1.5">
                  <h2 className="text-sm font-semibold text-[var(--text)]">What to do next</h2>
                  <p className="text-xs text-[var(--muted)]">
                    {activeRun.counts.failed > 0
                      ? `Review ${activeSample.displayName} logs at ${PIPELINE_STAGES[activeSample.currentStep - 1] ?? "failed step"}, then use Repeat run to resume from the failed step.`
                      : "All samples completed. Review outputs in Files or export a report."}
                  </p>
                </div>
              </section>

              {/* Underline Tabs */}
              <div className="border-b border-[var(--border)]">
                <div role="tablist" aria-label="Run views" className="flex flex-wrap gap-5">
                  {RUN_TABS.map((tab) => {
                    const isSelected = activeTab === tab;
                    return (
                      <button
                        key={tab}
                        role="tab"
                        aria-selected={isSelected}
                        type="button"
                        onClick={() => {
                          setActiveTab(tab);
                        }}
                        className={`min-h-[40px] border-b-2 px-1 text-sm font-medium transition-colors ${
                          isSelected
                            ? "border-[var(--accent)] text-[var(--text)]"
                            : "border-transparent text-[var(--muted)] hover:text-[var(--text)]"
                        }`}
                      >
                        {tab}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tab Panels */}
              {activeTab === "Steps" && (
                <section aria-label="Steps grid" className="bp-card overflow-x-auto">
                  <table className="bp-tabular w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-[var(--muted)]">
                        <th className="py-2 pr-4 font-medium">Sample</th>
                        <th className="py-2 pr-4 font-medium">Label</th>
                        {PIPELINE_STAGES.map((stage) => (
                          <th key={stage} className="py-2 pr-4 font-medium">
                            {stage}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {sortedSamples.map((sample) => {
                        const isSelected = sample.ref === activeSample.ref;
                        return (
                          <tr
                            key={sample.ref}
                            onClick={() => {
                              setSelectedSampleRef(sample.ref);
                              setSelectedStep(sample.currentStep);
                            }}
                            className={`cursor-pointer ${
                              isSelected ? "outline-2 outline-[var(--accent)]" : ""
                            }`}
                          >
                            <td className="py-2.5 pr-4 font-medium text-[var(--text)]">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedSampleRef(sample.ref);
                                  setSelectedStep(sample.currentStep);
                                }}
                                className="text-left"
                              >
                                {sample.displayName}
                              </button>
                            </td>
                            <td className="py-2.5 pr-4">
                              <SampleLabel sample={sample} isRevealed={guard.isRevealed} />
                            </td>
                            {sample.steps.map((stepItem) => (
                              <td key={stepItem.step} className="py-2.5 pr-4">
                                <StatusBadge status={stepItem.status} />
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </section>
              )}

              {activeTab === "Batch logs" && (
                <section aria-label="Batch logs" className="bp-card space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <h2 className="text-sm font-semibold text-[var(--text)]">
                        {activeSample.displayName}
                      </h2>
                      <p className="text-xs text-[var(--muted)]">
                        <SampleLabel sample={activeSample} isRevealed={guard.isRevealed} /> — Stage{" "}
                        {String(selectedStep)}: {activeStepObj?.name ?? "Stage"}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {activeSample.steps.map((stepItem) => (
                        <button
                          key={stepItem.step}
                          type="button"
                          aria-current={stepItem.step === selectedStep ? "step" : undefined}
                          onClick={() => {
                            setSelectedStep(stepItem.step);
                          }}
                          className={`bp-btn border px-3 text-xs ${
                            stepItem.step === selectedStep
                              ? "border-[var(--accent)] bg-[var(--bg)] font-medium text-[var(--text)]"
                              : "border-[var(--border)] text-[var(--muted)]"
                          }`}
                        >
                          {stepItem.name}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="font-mono overflow-x-auto rounded-[10px] border border-[var(--border)] bg-[var(--bg)] p-3 text-xs leading-relaxed">
                    {(activeStepObj?.logs ?? []).map((line, idx) => {
                      const isErrorLine = line.includes("ERROR:");
                      return (
                        <div
                          key={idx}
                          className={`flex gap-3 px-2 py-0.5 ${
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
                </section>
              )}

              {(activeTab === "Files" ||
                activeTab === "Inputs" ||
                activeTab === "Tasks" ||
                activeTab === "Cost") && (
                <section aria-label={`${activeTab} details`} className="bp-card space-y-2">
                  <h2 className="text-sm font-semibold text-[var(--text)]">{activeTab}</h2>
                  <p className="text-xs text-[var(--muted)]">
                    {activeTab} metadata for {activeRun.runId} ({activeRun.pipeline}),{" "}
                    {activeRun.counts.total} samples.
                  </p>
                </section>
              )}
            </>
          )}
        </main>
      </div>

      {userId && (
        <button
          type="button"
          aria-pressed={sharedPcMode}
          onClick={() => {
            setSharedPcMode((prev) => {
              const next = !prev;
              if (!next) {
                setReceiveQr(null);
                setActiveRunId(null);
                setReceivedRunIds([]);
                setSelectedSampleRef(null);
                setContinuedNote(null);
                setPendingBanner(null);
                setConfirmRepeatOpen(false);
              }
              return next;
            });
          }}
          style={{ boxShadow: "var(--shadow)" }}
          className={`fixed bottom-6 left-[234px] z-40 inline-flex min-h-[40px] items-center gap-2 rounded-full border px-4 text-xs font-semibold transition-colors ${
            sharedPcMode
              ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
              : "border-[var(--border)] bg-[var(--card)] text-[var(--text)]"
          }`}
        >
          <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0" fill="none" aria-hidden="true">
            <rect x="2" y="3" width="12" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
            <path d="M5.5 13.5h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span>{sharedPcMode ? "Shared PC: On" : "Shared PC: Off"}</span>
        </button>
      )}

      {pendingBanner && (
        <HandoffBanner
          busy={redeeming}
          onContinue={handleContinue}
          onDismiss={() => {
            setPendingBanner(null);
          }}
        />
      )}
    </div>
  );
}
