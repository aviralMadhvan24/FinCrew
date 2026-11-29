import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Payables",
  description: "Supplier invoices, matching status and scheduled payments.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
