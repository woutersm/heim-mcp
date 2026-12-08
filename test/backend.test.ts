import { describe, expect, it } from "vitest";

import { loadBackend } from "../src/eval/backend.ts";
import { loadCases } from "../src/eval/cases.ts";
import { checkBackendOptions } from "../src/eval/options.ts";
import { runEval } from "../src/eval/run.ts";

const CASES = "examples/stock/cases.json";
const BACKEND = "examples/stock/backend.js";

/** An endpoint that records each request and answers without calling a tool. */
function quietEndpoint() {
  const bodies: { messages: { role: string; content: string }[]; tools: { function: { name: string } }[] }[] = [];
  const call = (async (_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Ok." } }] }));
  }) as typeof fetch;
  return { bodies, call };
}

describe("loadBackend", () => {
  it("loads a module whose default export makes a backend", async () => {
    const make = await loadBackend(BACKEND);
    const backend = await make("2026-03-02");
    expect(backend.tools().map((t) => t.name)).toEqual(["stock_set", "stock_get"]);
  });

  it("refuses a module whose default export is not a function", async () => {
    await expect(loadBackend("test/fixtures/not-a-backend.js")).rejects.toThrow(
      "test/fixtures/not-a-backend.js: the default export must be a function that returns a ToolBackend.",
    );
  });

  it("names the file when the module cannot be loaded", async () => {
    await expect(loadBackend("test/fixtures/nowhere.js")).rejects.toThrow(/^test\/fixtures\/nowhere\.js: /);
  });
});

describe("runEval with another backend", () => {
  it("replays the example cases, each on a fresh backend", async () => {
    const { lines, ok } = await runEval(loadCases(CASES), undefined, await loadBackend(BACKEND));
    // The third case reads the flour the first case set: it passes only on a fresh backend.
    expect(lines).toEqual([
      "ok   set-with-aliases-and-a-string-count",
      "ok   get-a-known-item",
      "ok   get-an-item-nobody-recorded",
      "3/3 cases",
    ]);
    expect(ok).toBe(true);
  });

  it("takes a backend that is made asynchronously", async () => {
    const make = await loadBackend(BACKEND);
    const { ok } = await runEval(loadCases(CASES), undefined, async (today) => make(today));
    expect(ok).toBe(true);
  });

  it("sends the backend's tools and the case file's system text, with the date filled in", async () => {
    const e = quietEndpoint();
    await runEval(
      loadCases(CASES),
      { baseUrl: "http://x/v1", model: "local", fetch: e.call, now: () => 0 },
      await loadBackend(BACKEND),
    );
    expect(e.bodies).toHaveLength(2); // the replay-only case is skipped
    expect(e.bodies[0].tools.map((t) => t.function.name)).toEqual(["stock_set", "stock_get"]);
    expect(e.bodies[0].messages[0]).toEqual({
      role: "system",
      content:
        "You keep a pantry stock list through tools. Today is 2026-03-02. Use the tools, then answer in one short sentence.",
    });
  });

  it("keeps the demo's system text for a case file without one", async () => {
    const e = quietEndpoint();
    const file = { today: "2026-03-02", cases: [{ id: "x", message: "Hi", calls: [] }] };
    await runEval(file, { baseUrl: "http://x/v1", model: "local", fetch: e.call, now: () => 0 });
    expect(e.bodies[0].messages[0].content).toBe(
      "You manage a household todo list through tools. Today is 2026-03-02. Use the tools, then answer in one short sentence.",
    );
  });
});

describe("loadCases", () => {
  it("reads the system text of a case file", () => {
    expect(loadCases(CASES).system).toMatch(/^You keep a pantry stock list/);
    expect(loadCases("eval/demo-cases.json").system).toBeUndefined();
  });
});

describe("checkBackendOptions", () => {
  it("accepts the demo's options without --backend, and the general ones with it", () => {
    expect(() => checkBackendOptions({ "title-hint": true, "id-hint": true })).not.toThrow();
    expect(() => checkBackendOptions({ backend: "x.js", "no-descriptions": true, history: true })).not.toThrow();
  });

  it("refuses an option that rewrites the demo's tools when --backend is given", () => {
    for (const name of ["title-hint", "title-example", "id-hint", "title-lookup"]) {
      expect(() => checkBackendOptions({ backend: "x.js", [name]: true })).toThrow(
        `--${name} changes the demo's todo tools and cannot be used with --backend.`,
      );
    }
  });
});
