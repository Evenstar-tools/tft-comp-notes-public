import { HeroCompare } from "@/components/HeroCompare";
import type { ReactNode } from "react";
import "./item-library.css";

export const metadata = { title: "装备图鉴" };

export default function Layout({ children }: { children: ReactNode }) {
  return <>{children}<HeroCompare /></>;
}
