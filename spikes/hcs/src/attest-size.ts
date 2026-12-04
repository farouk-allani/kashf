// T1.5: how large can an ATTEST get? No network, no keys.
//   node src/attest-size.ts
import { MAX_ENTITY_CHARS, encodeMessage, messageBytes, worstCaseAttest } from "./attest.ts";

for (const chars of [MAX_ENTITY_CHARS, 255]) {
  const attest = worstCaseAttest("mainnet", chars);
  const bytes = messageBytes(attest);
  try {
    encodeMessage(attest);
    console.log(`[size] entity ${chars} chars → ${bytes} bytes: OK`);
  } catch (err) {
    console.log(`[size] entity ${chars} chars → refused: ${(err as Error).message}`);
  }
}
const { entity: _entity, ...noEntity } = worstCaseAttest("mainnet");
console.log(`[size] no entity → ${messageBytes(noEntity)} bytes`);
