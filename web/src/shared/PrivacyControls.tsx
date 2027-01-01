import type { KeyboardEvent } from "react";
import type { PrivacyGuard } from "./usePrivacyGuard.js";

interface PrivacyControlsProps {
  readonly guard: PrivacyGuard;
  readonly isPhone?: boolean;
}

export function PrivacyControls({ guard, isPhone = false }: PrivacyControlsProps) {
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      guard.startReveal();
    }
  };

  const handleKeyUp = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      guard.stopReveal();
    }
  };

  const btnClass = isPhone ? "bp-phone-btn" : "bp-btn";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onPointerDown={guard.startReveal}
        onPointerUp={guard.stopReveal}
        onPointerLeave={guard.stopReveal}
        onPointerCancel={guard.stopReveal}
        onKeyDown={handleKeyDown}
        onKeyUp={handleKeyUp}
        onBlur={guard.stopReveal}
        aria-pressed={guard.isRevealed}
        className={`${btnClass} select-none border border-[var(--border)] bg-[var(--card)] px-3.5 text-xs font-semibold text-[var(--text)]`}
      >
        {guard.isRevealed ? "Revealing labels..." : "Hold to reveal"}
      </button>
      <button
        type="button"
        onClick={guard.hideNow}
        className={`${btnClass} border border-[var(--border)] bg-[var(--card)] px-3.5 text-xs font-semibold text-[var(--text)]`}
      >
        Hide screen
      </button>
    </div>
  );
}
