import { readFileSync } from "node:fs";
import Type from "typebox";
import Value from "typebox/value";

const ScoreFile = Type.Object({
  model: Type.String(),
  runs: Type.Integer({ minimum: 1 }),
  scored: Type.Integer({ minimum: 0 }),
  passed: Type.Array(Type.Integer({ minimum: 0 })),
  cases: Type.Record(Type.String(), Type.Integer({ minimum: 0 })),
});

/**
 * A model's score on a case file: how many scored cases each run passed, and
 * how many runs each scored case passed.
 */
export type Score = {
  model: string;
  runs: number;
  scored: number;
  passed: number[];
  cases: Record<string, number>;
};

/** Reads a score that `heim-mcp-eval --save` wrote; anything else throws `Error("<path>: not a score file.")`. */
export function loadScore(path: string): Score {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Value.Check(ScoreFile, parsed) || (parsed as Score).passed.length !== (parsed as Score).runs)
    throw new Error(`${path}: not a score file.`);
  return parsed as Score;
}

const mean = (s: Score) => s.passed.reduce((n, p) => n + p, 0) / s.runs;

/**
 * The gate: a run passes when its mean score is at or above the lowest run of
 * the baseline, so the baseline's own spread is the tolerance. The lines name
 * each case whose pass rate fell or rose. Throws when the two scored other cases.
 */
export function compareBaseline(baseline: Score, current: Score): { lines: string[]; ok: boolean } {
  const gone = Object.keys(baseline.cases).filter((id) => !(id in current.cases));
  const added = Object.keys(current.cases).filter((id) => !(id in baseline.cases));
  if (gone.length > 0 || added.length > 0)
    throw new Error(
      "The baseline scored other cases than this run." +
        (gone.length > 0 ? ` Only in the baseline: ${gone.join(", ")}.` : "") +
        (added.length > 0 ? ` Only in this run: ${added.join(", ")}.` : ""),
    );

  const floor = Math.min(...baseline.passed);
  const lines = [
    `baseline: mean ${mean(baseline).toFixed(1)}/${baseline.scored} cases over ${baseline.runs} runs, ` +
      `range ${floor} to ${Math.max(...baseline.passed)} (model ${baseline.model})`,
  ];
  for (const word of ["worse: ", "better:"]) {
    for (const [id, was] of Object.entries(baseline.cases)) {
      const change = current.cases[id] / current.runs - was / baseline.runs;
      if (word === "worse: " ? change < 0 : change > 0)
        lines.push(`${word} ${id} ${was}/${baseline.runs} → ${current.cases[id]}/${current.runs}`);
    }
  }
  const ok = mean(current) >= floor;
  lines.push(
    ok
      ? `gate ok: mean ${mean(current).toFixed(1)} is at or above the baseline's lowest run, ${floor}.`
      : `gate FAIL: mean ${mean(current).toFixed(1)} is below the baseline's lowest run, ${floor}.`,
  );
  return { lines, ok };
}
