// [web]: Playwright against the built site. When Playwright's own Chromium is not installed, the newest
// cached headless shell is used, or AISUS_CHROMIUM when set.
import { chromium, defineConfig } from "@playwright/test";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SITE = 3220;

function browserPath(): string | undefined {
  if (process.env["AISUS_CHROMIUM"]) return process.env["AISUS_CHROMIUM"];
  if (existsSync(chromium.executablePath())) return undefined;
  const cache = join(homedir(), ".cache/ms-playwright");
  const shells = existsSync(cache) ? readdirSync(cache).filter((name) => name.startsWith("chromium_headless_shell-")).sort() : [];
  const newest = shells.at(-1);
  return newest === undefined ? undefined : join(cache, newest, "chrome-headless-shell-linux64/chrome-headless-shell");
}

const executablePath = browserPath();

export default defineConfig({
  testDir: "test/web",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://127.0.0.1:${SITE}`,
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  webServer: [
    {
      command: `npm run start -- -p ${SITE} -H 127.0.0.1`,
      url: `http://127.0.0.1:${SITE}/`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: { NEXT_TELEMETRY_DISABLED: "1" },
    },
  ],
});
