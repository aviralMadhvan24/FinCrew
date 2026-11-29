import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Risk & fraud",
  description: "Transaction monitoring, alert triage and case files.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
