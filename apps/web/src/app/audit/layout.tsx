import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Audit trail",
  description: "Hash-chained record of every agent action and human decision.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
