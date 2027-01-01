import { useCallback, useEffect, useState } from "react";

export interface PrivacyGuard {
  readonly isRevealed: boolean;
  readonly isHidden: boolean;
  readonly startReveal: () => void;
  readonly stopReveal: () => void;
  readonly hideNow: () => void;
  readonly resume: () => void;
}

/**
 * Manages masked-by-default label reveal and Hide now blanking.
 * Reveal ends automatically on release, window blur, or tab visibility loss.
 */
export function usePrivacyGuard(): PrivacyGuard {
  const [isRevealed, setIsRevealed] = useState(false);
  const [isHidden, setIsHidden] = useState(false);

  const startReveal = useCallback(() => {
    setIsHidden((hidden) => {
      if (!hidden) {
        setIsRevealed(true);
      }
      return hidden;
    });
  }, []);

  const stopReveal = useCallback(() => {
    setIsRevealed(false);
  }, []);

  const hideNow = useCallback(() => {
    setIsRevealed(false);
    setIsHidden(true);
  }, []);

  const resume = useCallback(() => {
    setIsRevealed(false);
    setIsHidden(false);
  }, []);

  useEffect(() => {
    const handleBlur = (): void => {
      setIsRevealed(false);
    };
    const handleVisibilityChange = (): void => {
      if (document.hidden) {
        setIsRevealed(false);
      }
    };

    window.addEventListener("blur", handleBlur);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  return {
    isRevealed,
    isHidden,
    startReveal,
    stopReveal,
    hideNow,
    resume,
  };
}
