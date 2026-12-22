// /install and /install/intellij find the newest release's VS Code extension and IntelliJ plugin
// (owner request, 2026-10-22).
import { describe, expect, test } from "vitest";
import { installTarget, installUrl, releasesRepo, type Release } from "../../src/lib/install";

const REPO = "aisusdev/aisus";

function release(tag: string, assets: string[], draft = false): Release {
  return { html_url: `https://github.com/${REPO}/releases/tag/${tag}`, draft, assets: assets.map((name) => ({ name, browser_download_url: `https://github.com/${REPO}/releases/download/${tag}/${name}` })) };
}

describe("install", () => {
  test("/install goes to the newest published release's .vsix, and to the releases page without one", () => {
    const releases = [release("v0.4.0", ["aisus-0.4.0.vsix"], true), release("v0.3.1", ["SHA256SUMS"]), release("v0.3.0", ["aisus.mjs", "aisus-0.3.0.vsix"])];
    expect(installTarget(releases, REPO)).toBe(`https://github.com/${REPO}/releases/download/v0.3.0/aisus-0.3.0.vsix`);
    expect(installTarget([release("v0.1.0", ["notes.txt"])], REPO)).toBe(`https://github.com/${REPO}/releases`);
  });

  test("/install/intellij goes to the newest published release's IntelliJ zip, never the skills zip, and to the releases page without one", () => {
    const releases = [release("v0.4.0", ["aisus-intellij-0.4.0.zip"], true), release("v0.3.3", ["aisus-skills.zip", "aisus-0.3.3.vsix"]), release("v0.3.2", ["aisus-skills.zip", "aisus-intellij-0.3.2.zip"])];
    expect(installTarget(releases, REPO, "intellij")).toBe(`https://github.com/${REPO}/releases/download/v0.3.2/aisus-intellij-0.3.2.zip`);
    expect(installTarget([release("v0.3.1", ["aisus-skills.zip", "aisus-0.3.1.vsix"])], REPO, "intellij")).toBe(`https://github.com/${REPO}/releases`);
  });

  test("the releases come from AISUS_RELEASES_REPO, and a failing or unreachable GitHub falls back to the releases page", async () => {
    expect(releasesRepo({ AISUS_RELEASES_REPO: REPO })).toBe(REPO);
    expect(releasesRepo({ AISUS_RELEASES_REPO: "not a repository" })).toBe("aisusdev/aisus");
    const asked: string[] = [];
    const found = await installUrl({ AISUS_RELEASES_REPO: REPO, GITHUB_API_URL: "http://github.test" }, async (url) => {
      asked.push(String(url));
      return Response.json([release("v0.3.0", ["aisus-0.3.0.vsix"])]);
    }, 0);
    expect(asked).toEqual([`http://github.test/repos/${REPO}/releases?per_page=20`]);
    expect(found).toBe(`https://github.com/${REPO}/releases/download/v0.3.0/aisus-0.3.0.vsix`);
    const fallback = await installUrl({ AISUS_RELEASES_REPO: "acme/down" }, async () => new Response("", { status: 503 }), 0);
    expect(fallback).toBe("https://github.com/acme/down/releases");
    const unreachable = await installUrl({ AISUS_RELEASES_REPO: "acme/offline" }, async () => {
      throw new TypeError("fetch failed");
    }, 0);
    expect(unreachable).toBe("https://github.com/acme/offline/releases");
  });
});
