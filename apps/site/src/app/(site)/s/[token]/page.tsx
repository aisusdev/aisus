// A share link from the hosted aisus cloud. aisus.dev no longer hosts maps, so every link opens this page.

export default function SharedMapPage() {
  return (
    <main className="page">
      <h1>Shared maps are no longer hosted</h1>
      <p>aisus.dev no longer hosts aisus cloud, so this share link has no map behind it. Ask the person who shared it for the map file, or draw your own map of the repository.</p>
      <p><a className="btn btn-primary" href="/get-started">Get Started</a></p>
    </main>
  );
}
