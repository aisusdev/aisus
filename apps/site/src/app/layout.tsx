// Every page of the site shares the document and the styles. Vercel's production deployment adds
// its page view counter.
import type { ReactNode } from "react";
import { analyticsScript } from "../lib/analytics";
import "./globals.css";
import "./site-redesign.css";

export const metadata = {
  title: "aisus",
  description: "aisus maps a repository into an architecture diagram whose boxes open the code they cite.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const analytics = analyticsScript();
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#page-content">Skip to content</a>
        {children}
        {analytics && <script defer src={analytics} />}
      </body>
    </html>
  );
}
