// The aisus site's Next.js configuration. The docs pages read files from the repository, so the
// build's root is the repository.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const config: NextConfig = {
  turbopack: { root: repository },
  outputFileTracingRoot: repository,
  poweredByHeader: false,
  // The docs pages read the repository's README, CONTRIBUTING and docs/, and serve docs/media/ (CLD-08).
  outputFileTracingIncludes: {
    "/docs/\\[\\[\\.\\.\\.slug\\]\\]": ["../../README.md", "../../CONTRIBUTING.md", "../../docs/*.md"],
    "/docs/media/\\[file\\]": ["../../docs/media/*"],
  },
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "same-origin" }, { key: "X-Frame-Options", value: "DENY" }] }];
  },
};

export default config;
