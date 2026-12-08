import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ToolBackend } from "../tools.ts";

/** Makes the backend one eval case runs against; `today` is the case file's date. */
export type BackendFactory = (today: string) => ToolBackend | Promise<ToolBackend>;

/**
 * Loads the module at `path` and returns its default export, which must be a
 * `BackendFactory`. A module that cannot be loaded, or whose default export is
 * not a function, throws `Error("<path>: ...")`.
 */
export async function loadBackend(path: string): Promise<BackendFactory> {
  let module: { default?: unknown };
  try {
    module = (await import(pathToFileURL(resolve(path)).href)) as { default?: unknown };
  } catch (e) {
    throw new Error(`${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (typeof module.default !== "function")
    throw new Error(`${path}: the default export must be a function that returns a ToolBackend.`);
  return module.default as BackendFactory;
}
