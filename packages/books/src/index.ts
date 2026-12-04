// Pure statement engine: buildStatement(facts) and statementHash. No I/O, clock or randomness.
export type * from "./input.ts";
export { buildStatement } from "./statement.ts";
export { statementHash, type Statement } from "@kashf/core";
