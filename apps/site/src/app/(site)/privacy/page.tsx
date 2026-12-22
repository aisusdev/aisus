// The site's privacy page: the site counts page views and stores nothing else.

export default function PrivacyPage() {
  return (
    <main className="page privacy-page">
      <h1>Privacy</h1>
      <section>
        <h2>Your code stays with you</h2>
        <p>Your coding agent runs on your machine or your CI runner. aisus never calls a language model and never reads your repository. The maps it draws are files in your repository.</p>
      </section>
      <section>
        <h2>What this site counts</h2>
        <p>The site counts page views with Vercel Web Analytics. It sets no cookies and stores no address, account or anything that tells one visitor from another. Nothing else is collected.</p>
      </section>
    </main>
  );
}
