import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Agents",
  description: "The thirteen finance roles and what each one is allowed to do.",
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
