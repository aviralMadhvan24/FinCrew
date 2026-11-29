"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { useLiveEvents } from "@/lib/ws";
import { ThemeWatcher } from "@/lib/theme";
import { AskFinance } from "@/components/AskFinance";
import { CommandPalette } from "@/components/shell/CommandPalette";
import { Sidebar } from "@/components/shell/Sidebar";
import { Topbar } from "@/components/shell/Topbar";

/**
 * The application frame: fixed left navigation, sticky top bar, scrolling
 * content. One live-event subscription for the whole app, so every screen stays
 * current without each page opening its own socket.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  useLiveEvents();
  const [navOpen, setNavOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => setNavOpen(false), [pathname]);

  // The 3D map wants the full viewport; every other page scrolls normally.
  const fullBleed = pathname === "/map";

  return (
    <div className="flex min-h-screen bg-canvas">
      <ThemeWatcher />
      {/* Desktop navigation */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-line bg-surface lg:flex">
        <Brand />
        <Sidebar />
      </aside>

      {/* Mobile navigation */}
      {navOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-overlay/50"
            onClick={() => setNavOpen(false)}
            role="presentation"
          />
          <aside className="absolute left-0 top-0 h-full w-64 border-r border-line bg-surface shadow-pop">
            <Brand onClose={() => setNavOpen(false)} />
            <Sidebar onNavigate={() => setNavOpen(false)} />
          </aside>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onOpenNav={() => setNavOpen(true)} />
        <main className={clsx("flex-1", fullBleed ? "min-h-0" : "px-4 py-5 sm:px-6 lg:px-8")}>
          <div className={fullBleed ? "h-full" : "mx-auto max-w-[1400px]"}>{children}</div>
        </main>
        {!fullBleed ? <Footer /> : null}
      </div>

      <CommandPalette />
      <AskFinance />
    </div>
  );
}

function Brand({ onClose }: { onClose?: () => void }) {
  return (
    <div className="flex h-14 items-center gap-2.5 border-b border-line px-4">
      <Link href="/" className="flex min-w-0 items-center gap-2.5">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-brand-600 text-xs font-bold text-white">
          FC
        </span>
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[13px] font-semibold text-ink-900">FinCrew</span>
          <span className="block truncate text-2xs text-ink-500">Rishi Mobility Group</span>
        </span>
      </Link>
      {onClose ? (
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm ml-auto" aria-label="Close navigation">
          ✕
        </button>
      ) : null}
    </div>
  );
}

function Footer() {
  return (
    <footer className="border-t border-line bg-surface px-4 py-3 text-2xs text-ink-400 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-2">
        <span>
          FinCrew — thirteen finance roles as agents over one shared company memory. Agents propose;
          people approve.
        </span>
        <span className="flex items-center gap-3">
          <Link className="hover:text-ink-600" href="/audit">
            Audit trail
          </Link>
          <Link className="hover:text-ink-600" href="/agents">
            Agent status
          </Link>
          <span>Demo data</span>
        </span>
      </div>
    </footer>
  );
}
