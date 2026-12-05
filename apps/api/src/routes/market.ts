// GET /.well-known/market-challenge (free, T2.15): proves to the h402 marketplace that this origin is
// the merchant that registered as Kashf. Its verifier reads the body as text and looks for the
// challenge on a line of its own; it follows no redirect. The challenge is public, not a key.
import type { Router } from "express";

export function marketRoutes(router: Router, o: { challenge: string }): void {
  router.get("/.well-known/market-challenge", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.type("text/plain").send(`${o.challenge}\n`);
  });
}
