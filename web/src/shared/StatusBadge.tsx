import type { SampleStatus } from "@benchpass/shared";

interface StatusBadgeProps {
  readonly status: SampleStatus;
  readonly labelOverride?: string;
}

const STATUS_VAR: Record<SampleStatus, string> = {
  done: "var(--success)",
  running: "var(--running)",
  queued: "var(--muted)",
  failed: "var(--error)",
};

const DEFAULT_WORDS: Record<SampleStatus, string> = {
  done: "Succeeded",
  running: "Running",
  queued: "Queued",
  failed: "Failed",
};

function StatusIcon({ status }: { readonly status: SampleStatus }) {
  switch (status) {
    case "done":
      return (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" aria-hidden="true">
          <path
            d="M3.5 8.5 6.5 11.5 12.5 4.5"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "running":
      return (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="2" strokeDasharray="20 8" />
        </svg>
      );
    case "queued":
      return (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="2" />
          <path d="M8 5v3l2 1.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
      );
    case "failed":
      return (
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0" fill="none" aria-hidden="true">
          <path
            d="M5 5l6 6M11 5l-6 6"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

export function StatusBadge({ status, labelOverride }: StatusBadgeProps) {
  return (
    <span
      style={{
        color: STATUS_VAR[status],
        borderColor: "var(--border)",
        backgroundColor: "var(--bg)",
      }}
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"
    >
      <StatusIcon status={status} />
      <span>{labelOverride ?? DEFAULT_WORDS[status]}</span>
    </span>
  );
}
