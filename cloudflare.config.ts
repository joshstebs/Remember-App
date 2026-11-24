import { bindings, defineConfig, defineWorker, triggers } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "remember-app",
    entrypoint: "./cloudflare-worker.ts",
    compatibilityDate: "2026-11-23",
    compatibilityFlags: ["nodejs_compat", "nodejs_compat_populate_process_env"],
    triggers: [triggers.scheduled({ schedule: "0 13 * * *" })],
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
    },
  }),
});
