import { describe, expect, it } from "vitest";
import { parseArgs } from "node:util";
import { HELP, numberOption, OPTIONS } from "../src/eval/options.ts";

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

describe("numberOption", () => {
  it("reads a count and a temperature", () => {
    expect(numberOption("runs", "5", { integer: true, min: 1 })).toBe(5);
    expect(numberOption("temperature", "0.7", { min: 0 })).toBe(0.7);
  });

  it("refuses what is not a number, not whole, or too small", () => {
    expect(() => numberOption("runs", "five", { integer: true, min: 1 })).toThrow(
      "--runs must be a whole number, at least 1.",
    );
    expect(() => numberOption("runs", "2.5", { integer: true, min: 1 })).toThrow(
      "--runs must be a whole number, at least 1.",
    );
    expect(() => numberOption("runs", "0", { integer: true, min: 1 })).toThrow(
      "--runs must be a whole number, at least 1.",
    );
    expect(() => numberOption("temperature", "-1", { min: 0 })).toThrow("--temperature must be a number, at least 0.");
    expect(() => numberOption("temperature", "", { min: 0 })).toThrow("--temperature must be a number, at least 0.");
  });
});
