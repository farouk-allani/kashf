import { CONFIG } from "./config.ts";

export function App() {
  if (!CONFIG.ok) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-24">
        <h1 className="font-serif text-5xl">Kashf</h1>
        <p className="mt-6 text-muted">This build is missing its public settings:</p>
        <ul className="mt-4 space-y-1 font-mono text-sm text-muted">
          {CONFIG.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-3xl px-6 py-24">
      <h1 className="font-serif text-6xl">Kashf</h1>
      <p className="mt-6 text-muted">A statement of account for AI agents.</p>
    </main>
  );
}
