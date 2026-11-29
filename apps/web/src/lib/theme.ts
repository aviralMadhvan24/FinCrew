"use client";

import { useEffect } from "react";
import { create } from "zustand";

/**
 * Theme: light, dark, or follow the operating system.
 *
 * The choice is stored under one key that an inline script in the document head
 * also reads, so the correct theme is applied before first paint — a finance
 * dashboard flashing white at 7am is a real complaint, not a nicety.
 */

import { THEME_STORAGE_KEY } from "./theme-constants";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

interface ThemeState {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  /** Re-reads the OS preference; used when mode is "system". */
  syncSystem: () => void;
}

function systemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function readStoredMode(): ThemeMode {
  if (typeof window === "undefined") return "system";
  const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
  return stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
}

function apply(resolved: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.style.colorScheme = resolved;
}

export const useTheme = create<ThemeState>((set, get) => ({
  // The server renders light; `ThemeWatcher` corrects it on mount from storage.
  mode: "system",
  resolved: "light",

  setMode: (mode) => {
    const resolved = mode === "system" ? systemTheme() : mode;
    if (typeof window !== "undefined") {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    }
    apply(resolved);
    set({ mode, resolved });
  },

  syncSystem: () => {
    if (get().mode !== "system") return;
    const resolved = systemTheme();
    apply(resolved);
    set({ resolved });
  },
}));

/**
 * Adopts the stored preference on mount and keeps following the OS while the
 * mode is "system". Mounted once, in the app shell.
 */
export function ThemeWatcher(): null {
  useEffect(() => {
    const mode = readStoredMode();
    const resolved = mode === "system" ? systemTheme() : mode;
    apply(resolved);
    useTheme.setState({ mode, resolved });

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => useTheme.getState().syncSystem();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return null;
}

/** Chart colours per theme — Recharts takes values, not classes. */
export interface ChartTheme {
  axis: { fill: string; fontSize: number };
  axisLine: string;
  grid: string;
  tooltip: React.CSSProperties;
  series: string[];
  positive: string;
  negative: string;
  neutral: string;
}

const LIGHT_CHART: ChartTheme = {
  axis: { fill: "#667085", fontSize: 11 },
  axisLine: "#d0d5dd",
  grid: "#e4e7ec",
  tooltip: {
    background: "#ffffff",
    border: "1px solid #e4e7ec",
    borderRadius: 8,
    boxShadow: "0 12px 16px -4px rgb(16 24 40 / 0.08)",
    fontSize: 12,
    color: "#101828",
  },
  series: ["#2563eb", "#7a5af8", "#17b26a", "#f79009", "#f04438"],
  positive: "#17b26a",
  negative: "#f04438",
  neutral: "#d0d5dd",
};

const DARK_CHART: ChartTheme = {
  axis: { fill: "#8b95a3", fontSize: 11 },
  axisLine: "#343e4d",
  grid: "#262e3a",
  tooltip: {
    background: "#141a22",
    border: "1px solid #343e4d",
    borderRadius: 8,
    boxShadow: "0 16px 24px -6px rgb(0 0 0 / 0.55)",
    fontSize: 12,
    color: "#f2f4f7",
  },
  series: ["#60a5fa", "#a78bfa", "#4ade80", "#fbbf24", "#f87171"],
  positive: "#4ade80",
  negative: "#f87171",
  neutral: "#343e4d",
};

export function useChartTheme(): ChartTheme {
  const resolved = useTheme((state) => state.resolved);
  return resolved === "dark" ? DARK_CHART : LIGHT_CHART;
}
