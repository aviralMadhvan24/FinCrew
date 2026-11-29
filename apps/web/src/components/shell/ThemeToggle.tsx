"use client";

import clsx from "clsx";
import { useTheme, type ThemeMode } from "@/lib/theme";

const OPTIONS: Array<{ mode: ThemeMode; label: string; icon: React.ReactNode }> = [
  { mode: "light", label: "Light", icon: <IconSun /> },
  { mode: "dark", label: "Dark", icon: <IconMoon /> },
  { mode: "system", label: "Match system", icon: <IconMonitor /> },
];

/** Three-way control: an explicit choice, or follow the operating system. */
export function ThemeToggle() {
  const mode = useTheme((state) => state.mode);
  const resolved = useTheme((state) => state.resolved);
  const setMode = useTheme((state) => state.setMode);

  return (
    <div
      role="radiogroup"
      aria-label="Colour theme"
      className="inline-flex items-center rounded-md border border-line bg-surface-subtle p-0.5"
    >
      {OPTIONS.map((option) => {
        const active = mode === option.mode;
        return (
          <button
            key={option.mode}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.label}
            title={
              option.mode === "system"
                ? `Match system (currently ${resolved})`
                : option.label
            }
            onClick={() => setMode(option.mode)}
            className={clsx(
              "grid h-6 w-6 place-items-center rounded transition",
              active
                ? "bg-surface text-ink-900 shadow-card"
                : "text-ink-400 hover:text-ink-700",
            )}
          >
            {option.icon}
          </button>
        );
      })}
    </div>
  );
}

function wrap(path: React.ReactNode) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {path}
    </svg>
  );
}

function IconSun() {
  return wrap(
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </>,
  );
}

function IconMoon() {
  return wrap(<path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />);
}

function IconMonitor() {
  return wrap(
    <>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </>,
  );
}
