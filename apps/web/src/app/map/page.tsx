import type { Metadata } from "next";
import { MapExplorer } from "@/components/map/MapExplorer";

export const metadata: Metadata = {
  title: "Group map",
  description: "Spatial overview of the group for walkthroughs and presentations.",
};

export default function MapPage() {
  return <MapExplorer />;
}
