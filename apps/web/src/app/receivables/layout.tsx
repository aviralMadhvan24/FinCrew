import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Receivables",
  description: "Customer invoices, ageing and collection forecast.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
