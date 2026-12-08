#!/usr/bin/env node
import { parseArgs } from "node:util";

import { loadCases } from "../eval/cases.ts";
import { HELP, OPTIONS } from "../eval/options.ts";
import { runEval } from "../eval/run.ts";
import type { ModelOptions } from "../eval/model.ts";

/** Prints why the command cannot run, then exits with 2. */
function usageError(e: unknown): never {
  console.error(e instanceof Error ? e.message : String(e));
  console.error("Run heim-mcp-eval --help for the options.");
  process.exit(2);
}

let values;
try {
  values = parseArgs({ options: OPTIONS }).values;
} catch (e) {
  usageError(e);
}

if (values.help) {
  console.log(HELP);
  process.exit(0);
}

let file;
try {
  file = loadCases(values.cases);
} catch (e) {
  usageError(e);
}

const model: ModelOptions | undefined = values.replay
  ? undefined
  : {
      baseUrl: values["base-url"],
      model: values.model,
      apiKey: process.env.OPENAI_API_KEY,
      fetch,
      plain: values.plain,
      reasoningEffort: values["reasoning-effort"],
      noDescriptions: values["no-descriptions"],
      extraTools: values["extra-tools"],
      history: values.history,
      titleLookup: values["title-lookup"],
      titleHint: values["title-hint"],
      titleExample: values["title-example"],
      idHint: values["id-hint"],
    };

const { lines, ok } = await runEval(file, model);
for (const line of lines) console.log(line);
process.exit(ok ? 0 : 1);
