import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

export default async function config(phase: string): Promise<NextConfig> {
  if (phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER) {
    const { prepareEditorArt } = await import("./scripts/prepare-editor-art.mjs");
    const { prepareGearIndex } = await import("./scripts/prepare-gear-index.mjs");
    const { prepareSmallPortraits } = await import("./scripts/prepare-small-portraits.mjs");
    // EdgeOne's Node 22.17 loads the config without TypeScript module support.
    // Enable it only for the generator that shares the homepage projection.
    await Promise.all([
      prepareEditorArt(),
      prepareSmallPortraits(),
      prepareGearIndex(),
      promisify(execFile)(process.execPath, ["--experimental-strip-types", "scripts/prepare-home-guide-template.mjs"]),
    ]);
  }
  // Next freezes each loaded config. EdgeOne injects its image loader on each load.
  return {
    agentRules: false,
    serverExternalPackages: ["@libsql/client", "libsql"],
  };
}
