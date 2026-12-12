import { HeroCompare } from "@/components/HeroCompare";
import type { ReactNode } from "react";

export const metadata = { title: "羁绊速查" };

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}<HeroCompare /></>;
}
