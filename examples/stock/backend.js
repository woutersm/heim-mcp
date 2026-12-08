import Type from "typebox";
import { ToolError } from "heim-mcp";

/**
 * A pantry stock list. heim-mcp-eval calls the default export once per case,
 * so every case starts from the same two items.
 */
export default function createBackend() {
  const stock = new Map([
    ["rice", 2],
    ["olive oil", 1],
  ]);
  const item = Type.String({ description: "The item's name, such as 'rice'." });

  return {
    tools: () => [
      {
        name: "stock_set",
        description: "Record how many of an item are in the pantry.",
        parameters: Type.Object({
          item,
          count: Type.Integer({ minimum: 0, description: "How many there are now." }),
        }),
        annotations: { readOnlyHint: false, idempotentHint: true },
        argAliases: { name: "item", amount: "count", quantity: "count" },
      },
      {
        name: "stock_get",
        description: "Say how many of an item are in the pantry.",
        parameters: Type.Object({ item }),
        annotations: { readOnlyHint: true },
        argAliases: { name: "item" },
      },
    ],
    call(name, args) {
      const key = String(args.item).trim().toLowerCase();
      if (name === "stock_set") {
        stock.set(key, args.count);
        return `${key}: ${args.count} in the pantry.`;
      }
      if (name === "stock_get") {
        if (!stock.has(key)) throw new ToolError(`Nothing recorded for '${key}'. Use stock_set to record it.`);
        return `${key}: ${stock.get(key)} in the pantry.`;
      }
      throw new Error(`No such tool '${name}'.`);
    },
  };
}
