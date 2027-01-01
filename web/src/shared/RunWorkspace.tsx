import type { RunSample } from "@benchpass/shared";

interface HiddenScreenProps {
  readonly onResume: () => void;
}

export function HiddenPrivacyScreen({ onResume }: HiddenScreenProps) {
  return (
    <section
      aria-label="Screen hidden"
      className="bp-card flex min-h-[60vh] flex-col items-center justify-center text-center"
    >
      <p className="text-sm font-medium text-[var(--muted)]">Run details hidden for privacy.</p>
      <button
        type="button"
        onClick={onResume}
        className="bp-btn mt-4 bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--on-accent)]"
      >
        Resume
      </button>
    </section>
  );
}

interface SampleLabelProps {
  readonly sample: RunSample;
  readonly isRevealed: boolean;
}

export function SampleLabel({ sample, isRevealed }: SampleLabelProps) {
  return (
    <span className="font-mono text-xs text-[var(--text)]">
      {isRevealed ? sample.labLabel : sample.maskedLabel}
    </span>
  );
}
