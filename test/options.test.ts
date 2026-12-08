import { describe, expect, it } from "vitest";
import { parseArgs } from "node:util";
import { HELP, OPTIONS } from "../src/eval/options.ts";

describe("heim-mcp-eval options", () => {
  it("describes every option in the help text", () => {
    for (const name of Object.keys(OPTIONS)) {
      expect(HELP, `help should describe --${name}`).toMatch(new RegExp(`^  --${name}(?=[ ,]|$)`, "m"));
    }
  });

  it("describes no option that does not exist", () => {
    const described = [...HELP.matchAll(/^  --([a-z-]+)/gm)].map((m) => m[1]);
    expect(described.sort()).toEqual(Object.keys(OPTIONS).sort());
  });

  it("parses --help and -h", () => {
    expect(parseArgs({ options: OPTIONS, args: ["--help"] }).values.help).toBe(true);
    expect(parseArgs({ options: OPTIONS, args: ["-h"] }).values.help).toBe(true);
    expect(parseArgs({ options: OPTIONS, args: [] }).values.help).toBe(false);
  });

  it("keeps each help line within 80 columns", () => {
    for (const line of HELP.split("\n")) expect(line.length, line).toBeLessThanOrEqual(80);
  });
});
