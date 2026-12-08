import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import type { CaseFileT } from "../src/eval/cases.ts";
import { checkGateOptions } from "../src/eval/options.ts";
import { runEval } from "../src/eval/run.ts";
import { compareBaseline, loadScore, type Score } from "../src/eval/score.ts";

const BASELINE: Score = {
  model: "small",
  runs: 4,
  scored: 3,
  passed: [2, 3, 2, 2],
  cases: { add: 4, done: 4, delete: 1 },
};

describe("compareBaseline", () => {
  it("passes a run whose mean is at the baseline's lowest run", () => {
    const now: Score = { model: "small", runs: 2, scored: 3, passed: [2, 2], cases: { add: 2, done: 2, delete: 0 } };
    expect(compareBaseline(BASELINE, now)).toEqual({
      lines: [
        "baseline: mean 2.3/3 cases over 4 runs, range 2 to 3 (model small)",
        "worse:  delete 1/4 → 0/2",
        "gate ok: mean 2.0 is at or above the baseline's lowest run, 2.",
      ],
      ok: true,
    });
  });

  it("fails a run whose mean is below the baseline's lowest run, and names what got worse and better", () => {
    const now: Score = { model: "small", runs: 2, scored: 3, passed: [1, 2], cases: { add: 2, done: 0, delete: 1 } };
    expect(compareBaseline(BASELINE, now)).toEqual({
      lines: [
        "baseline: mean 2.3/3 cases over 4 runs, range 2 to 3 (model small)",
        "worse:  done 4/4 → 0/2",
        "better: delete 1/4 → 1/2",
        "gate FAIL: mean 1.5 is below the baseline's lowest run, 2.",
      ],
      ok: false,
    });
  });

  it("refuses a baseline that scored other cases", () => {
    const now: Score = { model: "small", runs: 1, scored: 3, passed: [3], cases: { add: 1, done: 1, search: 1 } };
    expect(() => compareBaseline(BASELINE, now)).toThrow(
      "The baseline scored other cases than this run. Only in the baseline: delete. Only in this run: search.",
    );
  });
});

describe("loadScore", () => {
  const dir = mkdtempSync(join(tmpdir(), "heim-score-"));

  it("reads a score file", () => {
    const path = join(dir, "ok.json");
    writeFileSync(path, JSON.stringify(BASELINE));
    expect(loadScore(path)).toEqual(BASELINE);
  });

  it("refuses a file that is not a score", () => {
    const path = join(dir, "bad.json");
    writeFileSync(path, JSON.stringify({ model: "small", runs: 1 }));
    expect(() => loadScore(path)).toThrow(`${path}: not a score file.`);
  });

  it("refuses a score whose runs and passed disagree", () => {
    const path = join(dir, "short.json");
    writeFileSync(path, JSON.stringify({ ...BASELINE, passed: [2] }));
    expect(() => loadScore(path)).toThrow(`${path}: not a score file.`);
  });
});

describe("runEval's score", () => {
  const file: CaseFileT = {
    today: "2026-03-02",
    cases: [
      { id: "answer-only", message: "Hi", calls: [] },
      {
        id: "needs-a-call",
        message: "Add eggs",
        calls: [{ name: "todo_add", arguments: { title: "Eggs" }, reply: "" }],
      },
      { id: "golden", message: "x", replay_only: true, calls: [] },
      { id: "open", message: "y", unscored: true, calls: [] },
    ],
  };
  const answerOnly = (async () =>
    new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Hi." } }] }))) as typeof fetch;

  it("holds the passes of each run and of each scored case", async () => {
    const { score } = await runEval(file, {
      baseUrl: "http://x/v1",
      model: "small",
      fetch: answerOnly,
      now: () => 0,
      runs: 2,
      temperature: 1,
    });
    expect(score).toEqual({
      model: "small",
      runs: 2,
      scored: 2,
      passed: [1, 1],
      cases: { "answer-only": 2, "needs-a-call": 0 },
    });
  });

  it("is absent in replay mode", async () => {
    expect((await runEval(file)).score).toBeUndefined();
  });
});

describe("checkGateOptions", () => {
  it("accepts --save and --baseline in model mode", () => {
    expect(() => checkGateOptions({ replay: false, save: "a.json", baseline: "b.json" })).not.toThrow();
    expect(() => checkGateOptions({ replay: true })).not.toThrow();
  });

  it("refuses them with --replay", () => {
    expect(() => checkGateOptions({ replay: true, save: "a.json" })).toThrow(
      "--save holds a model's score and cannot be used with --replay.",
    );
    expect(() => checkGateOptions({ replay: true, baseline: "a.json" })).toThrow(
      "--baseline holds a model's score and cannot be used with --replay.",
    );
  });
});
