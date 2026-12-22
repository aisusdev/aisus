// The site loads Vercel's page view script on the production deployment only.
import { expect, test } from "vitest";
import { analyticsScript } from "../../src/lib/analytics";

test("the analytics script loads on Vercel's production deployment and nowhere else", () => {
  expect(analyticsScript({ VERCEL_ENV: "production" })).toBe("/_vercel/insights/script.js");
  expect(analyticsScript({ VERCEL_ENV: "preview" })).toBeNull();
  expect(analyticsScript({})).toBeNull();
});
