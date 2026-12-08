"use client";

import type { ComponentProps } from "react";
import template from "@/.home-guides/template.json";
import type { HomeGuideTemplate } from "@/lib/home-guide-index";
import { GuideList } from "./GuideList";

// Import the repository reference in the client bundle. Passing it through the
// server component boundary would embed the entire reference in every response.
export function PublishedGuideList(props: Omit<ComponentProps<typeof GuideList>, "template">) {
  return <GuideList {...props} template={template as HomeGuideTemplate} />;
}
