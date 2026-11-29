import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Ledger",
  description: "Journal entries and group consolidation.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
