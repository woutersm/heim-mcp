import { createDemoBackend } from "../demo/backend.ts";
import { matchCalls } from "./match.ts";
import { runModelCase, type ModelOptions, type Usage } from "./model.ts";
import { replayCase } from "./replay.ts";
import { connect } from "./connect.ts";
import type { BackendFactory } from "./backend.ts";
import type { Score } from "./score.ts";
import { plainCall } from "./plain.ts";
import { describeCorrections } from "./corrections.ts";
import { withExtraTools, withHints, withoutDescriptions, withTitleLookup } from "./variants.ts";
import { prepareCall } from "../validate.ts";
import type { PrepareCall } from "../server.ts";
import type { ToolBackend, ToolDef } from "../tools.ts";
import type { CaseFileT, EvalCase } from "./cases.ts";

type CaseResult = {
  /** "info": an unscored case in model mode, shown but not counted. */
  status: "ok" | "fail" | "skip" | "info";
  detail?: string;
  /** Model mode: what the argument check changed in the calls that ran. */
  corrected?: string[];
  /** Model mode: the calls the server turned away, as sent. */
  rejected?: string[];
  ran?: number;
  correctedCalls?: number;
  /** Model mode, unscored cases: the calls that ran, and the model's answer. */
  ranCalls?: string[];
  answer?: string;
  /** Model mode: what the case's requests cost; absent when a request failed. */
  usage?: Usage;
};

type ModelCall = { name: string; arguments: Record<string, unknown> };

/**
 * Whether the server ran a call rather than turning it away at the argument
 * check, and what the check changed. A turned-away call is not scored: the
 * model read the error and may have retried, and only what ran counts.
 */
function checkCall(tools: readonly ToolDef[], prepare: PrepareCall, call: ModelCall): string[] | null {
  const tool = tools.find((t) => t.name === call.name);
  if (tool === undefined) return null;
  try {
    return describeCorrections(tool, call.arguments, prepare(tool, call.arguments).args);
  } catch {
    return null;
  }
}

/** The backend, logging each call that reaches it with the arguments it got. */
function recorded(backend: ToolBackend, log: ModelCall[]): ToolBackend {
  return {
    tools: () => backend.tools(),
    call(name, args) {
      log.push({ name, arguments: args });
      return backend.call(name, args);
    },
  };
}

/** Runs one case against a fresh backend; a thrown error becomes a FAIL, never stops the run. */
async function runOne(
  c: EvalCase,
  today: string,
  model: ModelOptions | undefined,
  makeBackend: BackendFactory,
): Promise<CaseResult> {
  if (c.replay_only === true && model !== undefined) return { status: "skip" };
  // Scored are the calls that reach the todo tools (or the extra ones), with
  // the arguments they got: after the server's check, and after a title lookup.
  const reached: ModelCall[] = [];
  let backend = await makeBackend(today);
  if (model?.extraTools === true) backend = withExtraTools(backend);
  backend = recorded(backend, reached);
  if (model?.titleLookup === true) backend = withTitleLookup(backend);
  backend = withHints(backend, {
    titleHint: model?.titleHint,
    titleExample: model?.titleExample,
    idHint: model?.idHint,
  });
  if (model?.noDescriptions === true) backend = withoutDescriptions(backend);
  const prepare = model?.plain === true ? plainCall : prepareCall;
  const client = await connect(backend, prepare);
  const result: Omit<CaseResult, "status"> = {};
  try {
    let mismatches: string[];
    if (model === undefined) {
      mismatches = await replayCase(backend, c);
    } else {
      const { calls, answer, usage } = await runModelCase(client, c, today, model);
      result.usage = usage;
      const sent: ModelCall[] = [];
      result.corrected = [];
      result.rejected = [];
      result.correctedCalls = 0;
      for (const call of calls) {
        const corrections = checkCall(backend.tools(), prepare, call);
        if (corrections === null) {
          result.rejected.push(`${call.name} ${JSON.stringify(call.arguments)}`);
          continue;
        }
        sent.push(call);
        result.corrected.push(...corrections);
        if (corrections.length > 0) result.correctedCalls++;
      }
      result.ran = sent.length;
      if (c.unscored === true) {
        result.ranCalls = sent.map((call) => `${call.name} ${JSON.stringify(call.arguments)}`);
        result.answer = answer.replace(/\s+/g, " ").trim();
        return { status: "info", ...result };
      }
      mismatches = matchCalls(c.calls, reached, backend.tools(), today);
    }
    if (mismatches.length === 0) return { status: "ok", ...result };
    return { status: "fail", detail: mismatches.join("; "), ...result };
  } catch (e) {
    return { status: "fail", detail: e instanceof Error ? e.message : String(e), ...result };
  } finally {
    await client.close();
  }
}

/** ` [220 tokens, 1.0 s]` for one run, ` [mean 183 tokens, 0.8 s]` for several; empty without usage. */
function cost(results: CaseResult[]): string {
  const usages = results.flatMap((r) => (r.usage === undefined ? [] : [r.usage]));
  if (usages.length === 0) return "";
  const tokens = Math.round(usages.reduce((n, u) => n + u.promptTokens + u.completionTokens, 0) / usages.length);
  const seconds = (usages.reduce((n, u) => n + u.ms, 0) / usages.length / 1000).toFixed(1);
  return ` [${results.length > 1 ? "mean " : ""}${tokens > 0 ? `${tokens} tokens, ` : ""}${seconds} s]`;
}

function line(c: EvalCase, r: CaseResult): string {
  if (r.status === "skip") return `skip ${c.id} (replay only)`;
  let text =
    r.status === "info"
      ? `---- ${c.id}: ${r.ranCalls!.length > 0 ? r.ranCalls!.join("; ") : "no call ran"}`
      : r.status === "ok"
        ? `ok   ${c.id}`
        : `FAIL ${c.id}: ${r.detail}`;
  if (r.corrected !== undefined && r.corrected.length > 0) text += ` (corrected: ${r.corrected.join("; ")})`;
  if (r.rejected !== undefined && r.rejected.length > 0) text += ` (rejected: ${r.rejected.join("; ")})`;
  if (r.status === "info") text += ` | answer: ${r.answer}`;
  return text + cost([r]);
}

/** A case over several runs: how many passed, and why the first failing run failed. */
function runsLine(c: EvalCase, results: CaseResult[]): string {
  const passed = results.filter((r) => r.status === "ok").length;
  const failed = results.find((r) => r.status === "fail");
  return `${passed}/${results.length}`.padEnd(4) + ` ${c.id}` + (failed ? `: ${failed.detail}` : "") + cost(results);
}

/**
 * Runs every case, each against a fresh backend from `makeBackend` (the demo's
 * todo list by default); model mode when `model` is given, replay otherwise. With
 * `model.runs` above 1, every scored case runs that often, each run with its
 * number as the seed, and the summary gives the mean and range of the runs.
 * Model mode also returns the `score`, which `--save` writes and `--baseline` reads.
 */
export async function runEval(
  file: CaseFileT,
  model?: ModelOptions,
  makeBackend: BackendFactory = createDemoBackend,
): Promise<{ lines: string[]; ok: boolean; score?: Score }> {
  if (model !== undefined && file.system !== undefined) model = { system: file.system, ...model };
  const runs = model?.runs ?? 1;
  const lines: string[] = [];
  const passedPerRun: number[] = Array.from({ length: runs }, () => 0);
  let skipped = 0;
  let unscored = 0;
  let ran = 0;
  let corrected = 0;
  let rejected = 0;
  const passedPerCase: Record<string, number> = {};
  const total: Usage = { requests: 0, promptTokens: 0, completionTokens: 0, ms: 0 };
  for (const c of file.cases) {
    const results: CaseResult[] = [];
    for (let run = 1; run <= runs; run++) {
      const r = await runOne(c, file.today, model && runs > 1 ? { ...model, seed: run } : model, makeBackend);
      results.push(r);
      if (r.status === "ok") passedPerRun[run - 1]++;
      ran += r.ran ?? 0;
      corrected += r.correctedCalls ?? 0;
      rejected += r.rejected?.length ?? 0;
      total.promptTokens += r.usage?.promptTokens ?? 0;
      total.completionTokens += r.usage?.completionTokens ?? 0;
      total.ms += r.usage?.ms ?? 0;
      // A skipped case never runs, and an unscored one is shown once.
      if (r.status === "skip" || r.status === "info") break;
    }
    if (results[0].status === "skip") skipped++;
    else if (results[0].status === "info") unscored++;
    else passedPerCase[c.id] = results.filter((r) => r.status === "ok").length;
    lines.push(results.length > 1 ? runsLine(c, results) : line(c, results[0]));
  }
  const scored = file.cases.length - skipped - unscored;
  if (model === undefined) {
    lines.push(`${passedPerRun[0]}/${file.cases.length} cases`);
    return { lines, ok: passedPerRun[0] === scored };
  }
  lines.push(`calls: ${ran} ran, ${corrected} corrected, ${rejected} rejected`);
  const tokens = total.promptTokens + total.completionTokens;
  lines.push(
    `usage: ${tokens > 0 ? `${total.promptTokens} prompt + ${total.completionTokens} completion tokens, ` : ""}` +
      `${(total.ms / 1000).toFixed(1)} s`,
  );
  const rest = `${skipped} replay-only skipped` + (unscored > 0 ? `, ${unscored} unscored` : "");
  if (runs === 1) {
    lines.push(`${passedPerRun[0]}/${scored} cases, ${rest}`);
  } else {
    if ((model.temperature ?? 0) === 0)
      lines.push("note: temperature is 0, so the runs may be identical. Set --temperature to see variance.");
    const mean = (passedPerRun.reduce((n, p) => n + p, 0) / runs).toFixed(1);
    lines.push(`runs: ${passedPerRun.join(", ")} of ${scored}`);
    lines.push(
      `mean ${mean}/${scored} cases over ${runs} runs, ` +
        `range ${Math.min(...passedPerRun)} to ${Math.max(...passedPerRun)}, ${rest}`,
    );
  }
  const score: Score = { model: model.model, runs, scored, passed: passedPerRun, cases: passedPerCase };
  return { lines, ok: passedPerRun.every((p) => p === scored), score };
}
