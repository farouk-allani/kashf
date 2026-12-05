// What Kashf says about itself, in one place: kashf-profile writes it to Kashf's ENS name and
// erc8004 writes it to Kashf's ERC-8004 registration file, so both say the same thing.
// Every value comes from config.
import { need } from "./env.ts";

function httpsUrl(name: string): string {
  const url = new URL(need(name));
  if (url.protocol !== "https:") throw new Error(`${name} must be a public https URL`);
  return url.toString().replace(/\/$/, "");
}

export const web = httpsUrl("WEB_PUBLIC_URL");
export const api = httpsUrl("MAINNET_API_PUBLIC_URL");
export const x402Endpoint = `${api}/v1/statement`;
export const avatar = `${web}/favicon.svg`;

export const description =
  "Kashf keeps an AI agent's books on Hedera and shows which revenue came from someone else.";
