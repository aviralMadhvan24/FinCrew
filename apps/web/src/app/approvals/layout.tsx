import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Approvals",
  description: "Agent proposals awaiting a human decision.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
