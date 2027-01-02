import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "still-music",
    domains: ["music.ashishkamal.live"],
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-31",
    compatibilityFlags: ["nodejs_compat"],
    placement: {
      mode: "targeted",
      region: "aws:ap-south-1",
    },
    observability: {
      enabled: true,
      headSamplingRate: 1,
      logs: {
        enabled: true,
        headSamplingRate: 1,
        invocationLogs: true,
        persist: true,
      },
      traces: {
        enabled: true,
        headSamplingRate: 1,
        persist: true,
      },
    },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: [
        "/*",
        "!/_next/static/*",
        "!/*/_next/static/*",
        "!/dusk.jpg",
        "!/192.png",
        "!/512.png",
        "!/manifest.webmanifest",
        "!/sw.js",
      ],
    },
    env: {
      ASSETS: bindings.assets(),
      AUDIO: bindings.r2({ name: "still-music-audio" }),
    },
  }),
});
