import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Shared context",
  description: "What each company knows, and who is allowed to see it.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
