// The site counts page views with Vercel Web Analytics on the production deployment (2026-12-22).
// Vercel serves the script from the site's own domain, so no request leaves the site.

/** The analytics script's path, on Vercel's production deployment only. */
export function analyticsScript(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  return env["VERCEL_ENV"] === "production" ? "/_vercel/insights/script.js" : null;
}
