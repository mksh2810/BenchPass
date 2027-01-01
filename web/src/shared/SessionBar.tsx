import { useState, type SubmitEvent } from "react";

interface SessionBarProps {
  readonly userId: string | null;
  readonly onLogin: (username: string) => Promise<void>;
  readonly onLogout: () => Promise<void>;
}

export function SessionBar({ userId, onLogin, onLogout }: SessionBarProps) {
  const [username, setUsername] = useState("alex");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    void onLogin(username.trim())
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Sign-in failed.");
      })
      .finally(() => {
        setBusy(false);
      });
  };

  if (userId) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex min-h-[40px] items-center rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 text-[var(--text)]">
          Signed in as <strong className="ml-1 font-semibold">{userId}</strong>
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onLogout().finally(() => {
              setBusy(false);
            });
          }}
          className="bp-btn border border-[var(--border)] bg-[var(--card)] px-3 text-[var(--text)] disabled:opacity-50"
        >
          Sign out
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2 text-xs">
      <label className="sr-only" htmlFor="demo-username">
        Demo user
      </label>
      <input
        id="demo-username"
        type="text"
        value={username}
        onChange={(e) => {
          setUsername(e.target.value);
        }}
        placeholder="alex"
        className="min-h-[40px] w-28 rounded-[10px] border border-[var(--border)] bg-[var(--card)] px-3 text-[var(--text)] placeholder:text-[var(--muted)]"
      />
      <button
        type="submit"
        disabled={busy}
        className="bp-btn bg-[var(--accent)] px-3.5 font-semibold text-[var(--on-accent)] disabled:opacity-50"
      >
        Sign in
      </button>
      {error && (
        <span role="alert" className="text-[var(--error)]">
          {error}
        </span>
      )}
    </form>
  );
}
