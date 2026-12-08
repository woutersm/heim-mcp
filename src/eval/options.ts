import { fileURLToPath } from "node:url";

/** The options of `heim-mcp-eval`, in the form `parseArgs` takes. */
export const OPTIONS = {
  help: { type: "boolean", short: "h", default: false },
  replay: { type: "boolean", default: false },
  backend: { type: "string" },
  cases: {
    type: "string",
    default: fileURLToPath(new URL("../../eval/demo-cases.json", import.meta.url)),
  },
  "base-url": { type: "string", default: "http://localhost:8080/v1" },
  model: { type: "string", default: "local" },
  "reasoning-effort": { type: "string" },
  runs: { type: "string", default: "1" },
  temperature: { type: "string", default: "0" },
  save: { type: "string" },
  baseline: { type: "string" },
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

const DEMO_ONLY = ["title-hint", "title-example", "id-hint", "title-lookup"];

/** Throws when `--backend` comes with an option that rewrites the demo's todo tools. */
export function checkBackendOptions(values: Record<string, unknown>): void {
  if (values.backend === undefined) return;
  for (const name of DEMO_ONLY)
    if (values[name] === true)
      throw new Error(`--${name} changes the demo's todo tools and cannot be used with --backend.`);
}

/** Throws when `--save` or `--baseline` comes with `--replay`, which has no score to hold. */
export function checkGateOptions(values: Record<string, unknown>): void {
  for (const name of ["save", "baseline"])
    if (values.replay === true && values[name] !== undefined)
      throw new Error(`--${name} holds a model's score and cannot be used with --replay.`);
}

/** What `heim-mcp-eval --help` prints. */
export const HELP = `Usage: heim-mcp-eval --replay [--cases <file>] [--backend <module>]
       heim-mcp-eval --base-url <url> --model <name> [options]

Runs eval cases against the demo todo tools, or against your own. Exits 0
when every scored case passes, 1 when one fails, and 2 when the command
line or a file it names is wrong. With --baseline, exits 0 when the gate
passes and 1 when it fails.

  --help, -h
      Print this text.
  --replay
      Replay each case's calls and compare each reply. Needs no model.
  --cases <file>
      The case file. Default: eval/demo-cases.json of this package.
  --backend <module>
      Your own tools: a module whose default export is a function that
      takes the case file's date and returns a ToolBackend. It is called
      once per case. Default: the demo todo list.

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
  --save <file>
      Write the score as JSON: the passes of each run and of each case.
  --baseline <file>
      Compare with a saved score. The gate fails when this run's mean is
      below the baseline's lowest run. Names each case that got worse.

OPENAI_API_KEY is sent as the bearer token when it is set.

Model mode, what the model sees:

  --no-descriptions
      Remove the argument descriptions.
  --extra-tools
      Add six household tools, eleven in all.
  --history
      Put twelve earlier turns of chat before each message.

Model mode, the demo's tool designs (not with --backend):

  --title-hint
      Describe todo_add's title as the item only.
  --title-example
      The same description, with an example.
  --id-hint
      Describe the id of todo_done and todo_delete as one to look up.
  --title-lookup
      Let todo_done and todo_delete take a title instead of an id.`;
