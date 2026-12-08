import { fileURLToPath } from "node:url";

/** The options of `heim-mcp-eval`, in the form `parseArgs` takes. */
export const OPTIONS = {
  help: { type: "boolean", short: "h", default: false },
  replay: { type: "boolean", default: false },
  cases: {
    type: "string",
    default: fileURLToPath(new URL("../../eval/demo-cases.json", import.meta.url)),
  },
  "base-url": { type: "string", default: "http://localhost:8080/v1" },
  model: { type: "string", default: "local" },
  "reasoning-effort": { type: "string" },
  runs: { type: "string", default: "1" },
  temperature: { type: "string", default: "0" },
  plain: { type: "boolean", default: false },
  "no-descriptions": { type: "boolean", default: false },
  "extra-tools": { type: "boolean", default: false },
  history: { type: "boolean", default: false },
  "title-hint": { type: "boolean", default: false },
  "title-example": { type: "boolean", default: false },
  "id-hint": { type: "boolean", default: false },
  "title-lookup": { type: "boolean", default: false },
} as const;

/** A number option's value, or an `Error` that names the option and what it takes. */
export function numberOption(name: string, value: string, rule: { integer?: boolean; min: number }): number {
  const n = value.trim() === "" ? NaN : Number(value);
  if (!Number.isFinite(n) || n < rule.min || (rule.integer === true && !Number.isInteger(n)))
    throw new Error(`--${name} must be a ${rule.integer === true ? "whole number" : "number"}, at least ${rule.min}.`);
  return n;
}

/** What `heim-mcp-eval --help` prints. */
export const HELP = `Usage: heim-mcp-eval --replay [--cases <file>]
       heim-mcp-eval --base-url <url> --model <name> [options]

Runs eval cases against the demo todo tools. Exits 0 when every scored case
passes, 1 when one fails, 2 when the command line or the case file is wrong.

  --help, -h
      Print this text.
  --replay
      Replay each case's calls and compare each reply. Needs no model.
  --cases <file>
      The case file. Default: eval/demo-cases.json of this package.

Model mode, without --replay:

  --base-url <url>
      An OpenAI-compatible endpoint. Default: http://localhost:8080/v1
  --model <name>
      The model name sent to the endpoint. Default: local
  --reasoning-effort <value>
      Sent as reasoning_effort; "none" turns thinking off where supported.
  --plain
      Use a plain MCP server's argument check, to compare scores.
  --runs <n>
      Run every scored case n times, each run with its number as the seed.
      Prints a pass rate per case and the mean and range of the runs.
  --temperature <n>
      Sent as temperature. Default: 0, where runs may be identical.

OPENAI_API_KEY is sent as the bearer token when it is set.

Model mode, what the model sees:

  --no-descriptions
      Remove the argument descriptions.
  --extra-tools
      Add six household tools, eleven in all.
  --history
      Put twelve earlier turns of chat before each message.
  --title-hint
      Describe todo_add's title as the item only.
  --title-example
      The same description, with an example.
  --id-hint
      Describe the id of todo_done and todo_delete as one to look up.
  --title-lookup
      Let todo_done and todo_delete take a title instead of an id.`;
