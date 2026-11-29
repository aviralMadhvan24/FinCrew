import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Compliance",
  description: "GST, TDS, ROC and payroll statutory calendar.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
