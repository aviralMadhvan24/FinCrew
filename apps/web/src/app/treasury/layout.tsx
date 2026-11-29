import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Treasury",
  description: "Cash across banks and companies, forecast and reconciliation.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
