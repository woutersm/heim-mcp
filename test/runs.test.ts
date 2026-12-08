import { describe, expect, it } from "vitest";

import type { CaseFileT } from "../src/eval/cases.ts";
import { connect } from "../src/eval/connect.ts";
import { runModelCase, type ModelOptions } from "../src/eval/model.ts";
import { runEval } from "../src/eval/run.ts";
import { createDemoBackend } from "../src/demo/backend.ts";

const EGGS: CaseFileT = {
  today: "2026-03-02",
  cases: [
    {
      id: "eggs",
      message: "Put eggs on the shopping list",
      calls: [{ name: "todo_add", arguments: { title: "Eggs", list: "shopping" }, reply: "" }],
    },
  ],
};

/**
 * An endpoint that adds the eggs and then answers, with 100 prompt and 10
 * completion tokens per request. A run whose seed is in `lazySeeds` answers
 * without calling a tool. Every request takes 500 ms on `now`.
 */
function endpoint(lazySeeds: number[] = []) {
  const bodies: Record<string, unknown>[] = [];
  let clock = 0;
  const call = (async (_url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { role: string }[]; seed?: number };
    bodies.push(body);
    const last = body.messages[body.messages.length - 1];
    const lazy = body.seed !== undefined && lazySeeds.includes(body.seed);
    const message =
      last.role === "tool" || lazy
        ? { role: "assistant", content: "Done." }
        : {
            role: "assistant",
            tool_calls: [
              {
                id: "c1",
                type: "function",
                function: { name: "todo_add", arguments: JSON.stringify({ title: "Eggs", list: "shopping" }) },
              },
            ],
          };
    return new Response(
      JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 100, completion_tokens: 10 } }),
    );
  }) as typeof fetch;
  const now = () => (clock += 500);
  return { bodies, call, now };
}

describe("runModelCase usage", () => {
  it("sums the tokens and the request time of a case", async () => {
    const e = endpoint();
    const client = await connect(createDemoBackend("2026-03-02"));
    const result = await runModelCase(client, EGGS.cases[0], "2026-03-02", {
      baseUrl: "http://x/v1",
      model: "local",
      fetch: e.call,
      now: e.now,
    });
    await client.close();
    expect(result.usage).toEqual({ requests: 2, promptTokens: 200, completionTokens: 20, ms: 1000 });
  });

  it("counts no tokens when the endpoint reports none", async () => {
    const call = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Hi." } }] }))) as typeof fetch;
    const client = await connect(createDemoBackend("2026-03-02"));
    const result = await runModelCase(client, EGGS.cases[0], "2026-03-02", {
      baseUrl: "http://x/v1",
      model: "local",
      fetch: call,
      now: () => 0,
    });
    await client.close();
    expect(result.usage).toEqual({ requests: 1, promptTokens: 0, completionTokens: 0, ms: 0 });
  });

  it("sends temperature 0 and no seed unless told otherwise", async () => {
    const e = endpoint();
    const client = await connect(createDemoBackend("2026-03-02"));
    const base: ModelOptions = { baseUrl: "http://x/v1", model: "local", fetch: e.call, now: e.now };
    await runModelCase(client, EGGS.cases[0], "2026-03-02", base);
    await runModelCase(client, EGGS.cases[0], "2026-03-02", { ...base, temperature: 0.7, seed: 3 });
    await client.close();
    expect(e.bodies[0].temperature).toBe(0);
    expect("seed" in e.bodies[0]).toBe(false);
    expect(e.bodies[2].temperature).toBe(0.7);
    expect(e.bodies[2].seed).toBe(3);
  });
});

describe("runEval, one run", () => {
  it("shows each case's tokens and seconds, and the total", async () => {
    const e = endpoint();
    const { lines, ok } = await runEval(EGGS, { baseUrl: "http://x/v1", model: "local", fetch: e.call, now: e.now });
    expect(lines).toEqual([
      "ok   eggs [220 tokens, 1.0 s]",
      "calls: 1 ran, 0 corrected, 0 rejected",
      "usage: 200 prompt + 20 completion tokens, 1.0 s",
      "1/1 cases, 0 replay-only skipped",
    ]);
    expect(ok).toBe(true);
    expect("seed" in e.bodies[0]).toBe(false);
  });
});

describe("runEval, several runs", () => {
  it("gives a pass rate per case, the score of each run, and the mean and range", async () => {
    const e = endpoint([2]);
    const { lines, ok } = await runEval(EGGS, {
      baseUrl: "http://x/v1",
      model: "local",
      fetch: e.call,
      now: e.now,
      runs: 3,
      temperature: 0.7,
    });
    expect(lines).toEqual([
      "2/3  eggs: expected 1 calls, got 0 [mean 183 tokens, 0.8 s]",
      "calls: 2 ran, 0 corrected, 0 rejected",
      "usage: 500 prompt + 50 completion tokens, 2.5 s",
      "runs: 1, 0, 1 of 1",
      "mean 0.7/1 cases over 3 runs, range 0 to 1, 0 replay-only skipped",
    ]);
    expect(ok).toBe(false);
  });

  it("gives each run its own seed, from 1", async () => {
    const e = endpoint();
    await runEval(EGGS, { baseUrl: "http://x/v1", model: "local", fetch: e.call, now: e.now, runs: 3, temperature: 1 });
    expect(e.bodies.map((b) => b.seed)).toEqual([1, 1, 2, 2, 3, 3]);
  });

  it("passes when every run passes every case", async () => {
    const e = endpoint();
    const { lines, ok } = await runEval(EGGS, {
      baseUrl: "http://x/v1",
      model: "local",
      fetch: e.call,
      now: e.now,
      runs: 2,
      temperature: 0.5,
    });
    expect(lines[0]).toBe("2/2  eggs [mean 220 tokens, 1.0 s]");
    expect(lines.slice(-2)).toEqual([
      "runs: 1, 1 of 1",
      "mean 1.0/1 cases over 2 runs, range 1 to 1, 0 replay-only skipped",
    ]);
    expect(ok).toBe(true);
  });

  it("says that runs at temperature 0 may be identical", async () => {
    const e = endpoint();
    const { lines } = await runEval(EGGS, {
      baseUrl: "http://x/v1",
      model: "local",
      fetch: e.call,
      now: e.now,
      runs: 2,
    });
    expect(lines).toContain("note: temperature is 0, so the runs may be identical. Set --temperature to see variance.");
  });

  it("runs a replay-only case and an unscored case once", async () => {
    const file: CaseFileT = {
      today: "2026-03-02",
      cases: [
        { id: "golden", message: "x", replay_only: true, calls: [] },
        { id: "open", message: "Put eggs on the school list", unscored: true, calls: [] },
      ],
    };
    const e = endpoint();
    const { lines } = await runEval(file, {
      baseUrl: "http://x/v1",
      model: "local",
      fetch: e.call,
      now: e.now,
      runs: 3,
      temperature: 1,
    });
    expect(lines[0]).toBe("skip golden (replay only)");
    expect(lines[1]).toMatch(/^---- open: todo_add /);
    expect(e.bodies).toHaveLength(2);
  });
});
