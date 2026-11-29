"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import type { SearchHit } from "@fincrew/schema";
import { api } from "@/lib/api";
import { useMap } from "@/lib/store";

/**
 * Ctrl+K. Jumps to a company, agent, vendor, invoice or alert — the five things
 * people actually hunt for — and routes each hit to the screen where it can be
 * acted on, not just looked at.
 */

const KIND_LABEL: Record<SearchHit["kind"], string> = {
  entity: "Company",
  department: "Department",
  agent: "Agent",
  counterparty: "Counterparty",
  invoice: "Invoice",
  payment: "Payment",
  alert: "Alert",
};

export function CommandPalette() {
  const open = useMap((s) => s.commandOpen);
  const setOpen = useMap((s) => s.setCommandOpen);
  const setScopeEntity = useMap((s) => s.setScopeEntity);
  const router = useRouter();

  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const hits = useQuery({
    queryKey: ["search", query],
    queryFn: () => api.search(query),
    enabled: open && query.trim().length >= 2,
  });
  const results = hits.data ?? [];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(true);
      }
      if (event.key === "Escape") {
        if (useMap.getState().commandOpen) setOpen(false);
        else if (useMap.getState().askOpen) useMap.getState().setAskOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);

  useEffect(() => {
    if (open) {
      input.current?.focus();
      setCursor(0);
    }
  }, [open]);

  useEffect(() => setCursor(0), [query]);

  if (!open) return null;

  const jump = (hit: SearchHit) => {
    setOpen(false);
    setQuery("");
    switch (hit.kind) {
      case "entity":
        setScopeEntity(hit.id);
        router.push("/");
        break;
      case "agent":
        router.push(`/agents?agent=${hit.id}`);
        break;
      case "counterparty":
        router.push(`/risk?subject=${hit.id}`);
        break;
      case "invoice":
        router.push(`/payables?invoice=${hit.id}`);
        break;
      case "alert":
        router.push(`/risk?alert=${hit.id}`);
        break;
      default:
        router.push("/");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-overlay/40 p-4 pt-[12vh] backdrop-blur-sm"
      onClick={() => setOpen(false)}
      role="presentation"
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-card border border-line bg-surface shadow-pop"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Search"
      >
        <div className="flex items-center gap-2 border-b border-line px-3.5">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-ink-400" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
          </svg>
          <input
            ref={input}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setCursor((current) => Math.min(current + 1, results.length - 1));
              }
              if (event.key === "ArrowUp") {
                event.preventDefault();
                setCursor((current) => Math.max(current - 1, 0));
              }
              if (event.key === "Enter" && results[cursor]) jump(results[cursor]!);
            }}
            placeholder="Search companies, agents, vendors, invoices, alerts…"
            className="w-full bg-transparent py-3.5 text-[14px] text-ink-900 outline-none placeholder:text-ink-400"
            aria-label="Search"
          />
        </div>

        <ul className="max-h-[22rem] overflow-auto py-1">
          {results.map((hit, index) => (
            <li key={`${hit.kind}-${hit.id}`}>
              <button
                type="button"
                onMouseEnter={() => setCursor(index)}
                onClick={() => jump(hit)}
                className={clsx(
                  "flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left",
                  index === cursor ? "bg-brand-50" : "hover:bg-surface-subtle",
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium text-ink-900">
                    {hit.label}
                  </span>
                  <span className="block truncate text-xs text-ink-500">{hit.sublabel}</span>
                </span>
                <span className="pill pill-neutral shrink-0">{KIND_LABEL[hit.kind]}</span>
              </button>
            </li>
          ))}

          {query.trim().length >= 2 && results.length === 0 && !hits.isFetching ? (
            <li className="px-3.5 py-6 text-center text-[13px] text-ink-500">
              Nothing matched “{query}”.
            </li>
          ) : null}

          {query.trim().length < 2 ? (
            <li className="px-3.5 py-3">
              <p className="text-xs text-ink-500">
                Type at least two characters. Try{" "}
                {["volt", "amara", "INV-1042", "treasury"].map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => setQuery(example)}
                    className="link mx-0.5"
                  >
                    {example}
                  </button>
                ))}
              </p>
            </li>
          ) : null}
        </ul>

        <div className="flex items-center justify-between border-t border-line bg-surface-subtle px-3.5 py-2 text-2xs text-ink-500">
          <span>↑↓ to navigate · Enter to open · Esc to close</span>
          <span>{results.length > 0 ? `${results.length} result(s)` : ""}</span>
        </div>
      </div>
    </div>
  );
}
