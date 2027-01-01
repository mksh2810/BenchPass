interface HandoffBannerProps {
  readonly busy: boolean;
  readonly onContinue: () => void;
  readonly onDismiss: () => void;
}

/**
 * Bottom-right toast: fixed generic text + Continue button.
 * Never displays run, sample, patient, or error details.
 */
export function HandoffBanner({ busy, onContinue, onDismiss }: HandoffBannerProps) {
  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label="Handoff ready"
      className="bp-card fixed right-6 bottom-6 z-50 flex max-w-sm items-center justify-between gap-3 shadow-lg"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent)] text-[var(--on-accent)]"
        >
          <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none">
            <path
              d="M4 10h12m0 0-4-4m4 4-4 4"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <p className="text-sm font-medium text-[var(--text)]">A run is ready to continue</p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onContinue}
          className="bp-btn bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--on-accent)] disabled:opacity-50"
        >
          {busy ? "Opening..." : "Continue"}
        </button>
        <button
          type="button"
          aria-label="Dismiss handoff toast"
          onClick={onDismiss}
          className="bp-btn px-2 text-xs text-[var(--muted)] hover:text-[var(--text)]"
        >
          ×
        </button>
      </div>
    </aside>
  );
}
