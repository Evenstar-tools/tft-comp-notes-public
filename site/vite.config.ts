import { defineConfig } from "vite";
import vinext from "vinext";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  ...(process.env.TFT_POSITION_PREVIEW === "1" && { build: { outDir: "out/position-preview" } }),
  define: { "process.env.NEXT_PUBLIC_TFT_LIVE_RELEASES": JSON.stringify(process.env.TFT_POSITION_PREVIEW === "1" ? "0" : "1"),
    "process.env.NEXT_PUBLIC_TFT_POSITION_PILOT": JSON.stringify(process.env.TFT_POSITION_PREVIEW === "1" ? "1" : "0") },
  plugins: [
    vinext(),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
