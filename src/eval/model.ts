import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { EvalCase } from "./cases.ts";
import { HISTORY } from "./variants.ts";

type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content?: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
type AssistantMessage = Extract<ChatMessage, { role: "assistant" }>;

/** What a case cost: requests to the endpoint, the tokens it reported, and the time the requests took. */
export type Usage = { requests: number; promptTokens: number; completionTokens: number; ms: number };

export type ModelOptions = {
  baseUrl: string;
  model: string;
  apiKey?: string;
  fetch: typeof fetch;
  maxSteps?: number;
  /** How long one request may take before the case fails; 300000 (five minutes) by default. */
  timeoutMs?: number;
  /** The system text, with `{today}` replaced by the date; the demo's household text by default. */
  system?: string;
  /** Sent as `temperature`; 0 by default. */
  temperature?: number;
  /** Sent as `seed` when set. `runEval` sets it to the run's number when there are several runs. */
  seed?: number;
  /** How often `runEval` runs each scored case; 1 by default. */
  runs?: number;
  /** The clock request time is measured on, in milliseconds; `performance.now` by default. */
  now?: () => number;
  /** Serve the tools with a plain MCP schema check instead of heim-mcp's, for comparison. */
  plain?: boolean;
  /** Sent as `reasoning_effort` when set; "none" turns thinking off on servers that support it. */
  reasoningEffort?: string;
  /** Put twelve earlier turns of household chat before each case's message. */
  history?: boolean;
  /** Serve the tools without argument descriptions. */
  noDescriptions?: boolean;
  /** Serve six more household tools beside the todo tools. */
  extraTools?: boolean;
  /** Let todo_done and todo_delete take a title instead of an id. */
  titleLookup?: boolean;
  /** Describe todo_add's title as the item only. */
  titleHint?: boolean;
  /** The same title description with an example ("'Bread' for 'add bread to the shopping list'"). */
  titleExample?: boolean;
  /** Describe the id of todo_done and todo_delete as one to look up, never to guess. */
  idHint?: boolean;
};

const SYSTEM = (today: string) =>
  `You manage a household todo list through tools. Today is ${today}. Use the tools, then answer in one short sentence.`;

/**
 * Drives a case through a real model: asks the endpoint for messages, calls the
 * MCP tools it asks for, and returns every call it made, the final answer,
 * and what the requests cost.
 */
export async function runModelCase(
  client: Client,
  c: EvalCase,
  today: string,
  opts: ModelOptions,
): Promise<{ calls: { name: string; arguments: Record<string, unknown> }[]; answer: string; usage: Usage }> {
  const listed = await client.listTools();
  const tools = listed.tools.map((t) => ({
    type: "function" as const,
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));

  const messages: ChatMessage[] = [
    { role: "system", content: opts.system?.replaceAll("{today}", today) ?? SYSTEM(today) },
    ...(opts.history === true ? HISTORY : []),
    { role: "user", content: c.message },
  ];
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const maxSteps = opts.maxSteps ?? 6;
  let answer = "";
  const usage: Usage = { requests: 0, promptTokens: 0, completionTokens: 0, ms: 0 };
  const now = opts.now ?? (() => performance.now());

  for (let step = 0; step < maxSteps; step++) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (opts.apiKey !== undefined) headers.authorization = `Bearer ${opts.apiKey}`;
    const timeoutMs = opts.timeoutMs ?? 300_000;
    let res: Response;
    const started = now();
    try {
      res = await opts.fetch(`${opts.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: opts.model,
          temperature: opts.temperature ?? 0,
          ...(opts.seed !== undefined && { seed: opts.seed }),
          messages,
          tools,
          ...(opts.reasoningEffort !== undefined && { reasoning_effort: opts.reasoningEffort }),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "TimeoutError")
        throw new Error(`Model endpoint did not answer within ${timeoutMs / 1000} seconds.`);
      throw e;
    }
    if (!res.ok) throw new Error(`Model endpoint answered ${res.status}.`);
    const data = (await res.json()) as {
      choices?: { message?: AssistantMessage }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    usage.requests += 1;
    usage.promptTokens += data.usage?.prompt_tokens ?? 0;
    usage.completionTokens += data.usage?.completion_tokens ?? 0;
    usage.ms += now() - started;
    const message = data.choices?.[0]?.message;
    if (message?.tool_calls && message.tool_calls.length > 0) {
      // Send the assistant message back as it came (content may be absent).
      messages.push(message as ChatMessage);
      for (const tc of message.tool_calls) {
        let args: Record<string, unknown>;
        let parsed: unknown;
        try {
          parsed = JSON.parse(tc.function.arguments);
        } catch {
          messages.push({ role: "tool", tool_call_id: tc.id, content: "Invalid arguments: not valid JSON." });
          calls.push({ name: tc.function.name, arguments: {} });
          continue;
        }
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          messages.push({ role: "tool", tool_call_id: tc.id, content: "Invalid arguments: expected a JSON object." });
          calls.push({ name: tc.function.name, arguments: {} });
          continue;
        }
        args = parsed as Record<string, unknown>;
        calls.push({ name: tc.function.name, arguments: args });
        const toolResult = (await client.callTool({ name: tc.function.name, arguments: args })) as {
          content: unknown;
          isError?: boolean;
        };
        const first = (toolResult.content as Array<{ type: string; text?: string }>)[0];
        const text = first?.text ?? "";
        messages.push({ role: "tool", tool_call_id: tc.id, content: text });
      }
    } else {
      answer = message?.content ?? "";
      break;
    }
  }
  return { calls, answer, usage };
}
