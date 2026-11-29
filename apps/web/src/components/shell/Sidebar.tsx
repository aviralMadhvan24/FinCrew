"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { api } from "@/lib/api";
import { ThemeToggle } from "@/components/shell/ThemeToggle";

/**
 * Primary navigation, grouped the way a finance team actually divides work:
 * what needs a decision, the day-to-day ledgers, oversight, and the system
 * itself. The 3D map lives under Insights as one visualisation, not as the
 * product's front door.
 */

interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
  /** Shows a live count badge. */
  badge?: "approvals" | "alerts";
  hint?: string;
}

const SECTIONS: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "Overview",
    items: [
      { href: "/", label: "Dashboard", icon: <IconGrid /> },
      { href: "/approvals", label: "Approvals", icon: <IconCheck />, badge: "approvals" },
    ],
  },
  {
    title: "Operations",
    items: [
      { href: "/payables", label: "Payables", icon: <IconInvoiceOut /> },
      { href: "/receivables", label: "Receivables", icon: <IconInvoiceIn /> },
      { href: "/treasury", label: "Treasury", icon: <IconBank /> },
      { href: "/ledger", label: "Ledger", icon: <IconBook /> },
    ],
  },
  {
    title: "Oversight",
    items: [
      { href: "/risk", label: "Risk & fraud", icon: <IconShield />, badge: "alerts" },
      { href: "/compliance", label: "Compliance", icon: <IconCalendar /> },
      { href: "/audit", label: "Audit trail", icon: <IconTrail /> },
    ],
  },
  {
    title: "System",
    items: [
      { href: "/agents", label: "Agents", icon: <IconAgents /> },
      { href: "/context", label: "Shared context", icon: <IconBrain /> },
      {
        href: "/map",
        label: "Group map (3D)",
        icon: <IconCube />,
        hint: "Spatial view of the group — presentation aid",
      },
    ],
  },
];

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const tasks = useQuery({
    queryKey: ["tasks", "open"],
    queryFn: () => api.tasks({ status: "open" }),
  });
  const alerts = useQuery({ queryKey: ["alerts"], queryFn: () => api.alerts() });

  const counts = {
    approvals: tasks.data?.length ?? 0,
    alerts: (alerts.data ?? []).filter(
      (alert) => alert.status === "open" || alert.status === "investigating",
    ).length,
  };

  return (
    <nav className="flex h-full flex-col overflow-y-auto px-3 pb-4" aria-label="Main">
      {SECTIONS.map((section) => (
        <div key={section.title}>
          <p className="nav-section">{section.title}</p>
          <ul className="space-y-0.5">
            {section.items.map((item) => {
              const active =
                item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              const badge = item.badge ? counts[item.badge] : 0;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    title={item.hint}
                    aria-current={active ? "page" : undefined}
                    className={clsx("nav-item", active && "nav-item-active")}
                  >
                    <span className={clsx("shrink-0", active ? "text-brand-600" : "text-ink-400")}>
                      {item.icon}
                    </span>
                    <span className="flex-1 truncate">{item.label}</span>
                    {badge > 0 ? (
                      <span
                        className={clsx(
                          "tnum rounded-full px-1.5 py-px text-2xs font-semibold",
                          item.badge === "alerts"
                            ? "bg-danger-50 text-danger-700"
                            : "bg-warning-50 text-warning-700",
                        )}
                      >
                        {badge}
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      <div className="mt-auto pt-6">
        {/* The top bar hides the theme control on narrow screens, so it lives
            here too — this drawer is the only navigation on mobile. */}
        <div className="mb-2 flex items-center justify-between gap-2 px-1 sm:hidden">
          <span className="label">Theme</span>
          <ThemeToggle />
        </div>

        <div className="rounded-md border border-line bg-surface-subtle p-3">
          <p className="text-2xs font-semibold uppercase tracking-[0.06em] text-ink-500">
            Maker-checker is on
          </p>
          <p className="mt-1 text-xs leading-relaxed text-ink-600">
            Agents propose. Payments, journal entries, filings and inter-company loans need a human
            approver who did not propose them.
          </p>
        </div>
      </div>
    </nav>
  );
}

/* ------------------------------------------------------------------ icons */
/* Inline 16px strokes: no icon dependency, consistent weight, themeable. */

function base(path: React.ReactNode) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {path}
    </svg>
  );
}

function IconGrid() {
  return base(
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>,
  );
}
function IconCheck() {
  return base(
    <>
      <path d="M9 11l3 3 7-7" />
      <path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h8" />
    </>,
  );
}
function IconInvoiceOut() {
  return base(
    <>
      <path d="M5 3h10l4 4v14H5z" />
      <path d="M9 13h6M9 17h4" />
      <path d="M15 3v4h4" />
    </>,
  );
}
function IconInvoiceIn() {
  return base(
    <>
      <path d="M19 3H9L5 7v14h14z" />
      <path d="M15 13H9M15 17h-4" />
      <path d="M9 3v4H5" />
    </>,
  );
}
function IconBank() {
  return base(
    <>
      <path d="M3 10l9-6 9 6" />
      <path d="M5 10v9h14v-9" />
      <path d="M9 19v-5h6v5" />
    </>,
  );
}
function IconBook() {
  return base(
    <>
      <path d="M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2z" />
      <path d="M8 7h7M8 11h7" />
    </>,
  );
}
function IconShield() {
  return base(
    <>
      <path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z" />
      <path d="M9.5 12l1.8 1.8L15 10" />
    </>,
  );
}
function IconCalendar() {
  return base(
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>,
  );
}
function IconTrail() {
  return base(
    <>
      <circle cx="6" cy="7" r="2" />
      <circle cx="18" cy="17" r="2" />
      <path d="M8 7h6a3 3 0 0 1 0 6H9a3 3 0 0 0 0 6h7" />
    </>,
  );
}
function IconAgents() {
  return base(
    <>
      <rect x="4" y="8" width="16" height="11" rx="2" />
      <path d="M12 4v4M9 13h.01M15 13h.01M9.5 16h5" />
    </>,
  );
}
function IconBrain() {
  return base(
    <>
      <path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5.8V15a3 3 0 0 0 3 3h1" />
      <path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5.8V15a3 3 0 0 1-3 3h-1" />
      <path d="M12 4v16" />
    </>,
  );
}
function IconCube() {
  return base(
    <>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
    </>,
  );
}
