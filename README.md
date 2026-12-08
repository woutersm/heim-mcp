# heim-mcp

[![CI](https://github.com/woutersm/heim-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/woutersm/heim-mcp/actions/workflows/ci.yml)

heim-mcp is a TypeScript library that serves tools over MCP (stdio) to small and local
models. You define each tool once with a [TypeBox](https://github.com/sinclairzx81/typebox)
schema. heim-mcp corrects the argument mistakes small models make, checks the result against
the schema, and returns each error as one English sentence the model can act on. It ships
with a demo server and an eval that replays golden cases through a real MCP client.

Status: in development. This README describes version 0.1.0, which is not on npm yet: run it
from a clone.

## Capabilities

- Serves any `ToolBackend` over MCP, with `createServer` for any transport or `serveStdio`.
- Normalises arguments before the schema check: JSON-string arguments, `null` and empty
  optional values, argument aliases and padded names, numbers and booleans sent as strings,
  enum values in any case.
- Drops unknown arguments and runs the call, then says after the reply what it ignored.
- Returns every failure as an MCP result with `isError: true` and one sentence, so the model
  reads it and retries.
- Rejects tools with nested objects or arrays in their arguments at startup.
- Publishes `readOnlyHint`, `destructiveHint` and `idempotentHint` in `tools/list`.
- Logs to stderr only, with the tool name and the error type, never arguments or replies.
- Replays eval cases in CI without a model, and runs the same cases against any
  OpenAI-compatible endpoint.

## Try the demo

The demo is an in-memory household todo list with invented data. Clone and build it first:

```sh
git clone https://github.com/woutersm/heim-mcp.git
cd heim-mcp
npm ci && npm run build
```

The build puts the `heim-mcp-demo` server at `dist/bin/demo.js`.

Claude Code, from the clone:

```sh
claude mcp add heim-demo -- node "$PWD/dist/bin/demo.js"
```

Claude Desktop, in `claude_desktop_config.json`, with the absolute path to your clone:

```json
{
  "mcpServers": {
    "heim-demo": {
      "command": "node",
      "args": ["/absolute/path/to/heim-mcp/dist/bin/demo.js"]
    }
  }
}
```

| Tool | Does | Annotations |
| --- | --- | --- |
| `todo_add` | adds a todo with `title`, optional `list` (`home`, `shopping`, `garden`) and `due` (`YYYY-MM-DD`, `today`, `tomorrow`) | |
| `todo_list` | lists open todos, optionally for one `list`, or done ones with `done: true` | read-only |
| `todo_done` | marks todo `id` as done | idempotent |
| `todo_delete` | deletes todo `id` | destructive |
| `todo_search` | finds todos whose title contains `query` | read-only |

## Define your own tools

Until heim-mcp is on npm, install it into your project from a built clone with
`npm install /path/to/heim-mcp`.

```ts
import Type from "typebox";
import { serveStdio, ToolError, type ToolBackend } from "heim-mcp";

const backend: ToolBackend = {
  tools: () => [
    {
      name: "todo_done",
      description: "Mark a todo as done.",
      parameters: Type.Object({ id: Type.Integer({ minimum: 1, description: "The todo's id" }) }),
      annotations: { readOnlyHint: false, idempotentHint: true },
      argAliases: { todo_id: "id" },
    },
  ],
  call(name, args) {
    const todo = todos.get(args.id as number);
    if (!todo) throw new ToolError(`No todo #${args.id}. Use todo_list to see the ids.`);
    todo.done = true;
    return `Done: #${todo.id} '${todo.title}'.`;
  },
};

await serveStdio(backend, { name: "my-todos", version: "1.0.0" });
```

A `ToolDef` has a `name`, a `description`, flat `parameters`, and optional `annotations`,
`argAliases` (alias to argument) and `valueAliases` (per argument, alias to enum value).
`call` receives clean arguments and returns the text the model reads. A `ToolError` reaches
the model as its message. Any other error reaches the model as an internal-error sentence.

`prepareArguments(tool, raw)` exports the validator on its own.

## Argument handling

Before the schema check, heim-mcp:

- parses arguments that arrive as a JSON string
- drops arguments whose value is `null`, and optional arguments sent as an empty or blank string
- trims whitespace around argument names, renames aliases from `argAliases`, and matches
  argument names in any case
- converts `"3"` to `3` for an integer, `"true"` to `true` for a boolean, and `42` to `"42"`
  for a string
- matches enum values in any case, and through `valueAliases` (`Groceries` and `boodschappen`
  become `shopping`)

An unknown argument does not fail the call. heim-mcp drops it, runs the tool, and adds one
sentence after the reply:

```
Added #9 'Milk' to home.
Ignored unknown argument 'colour'. todo_add takes: title, list, due.
```

In the eval, a 2B model whose call was rejected over an unknown argument then answered as if
the call had worked. Dropping the argument does what it meant, and the sentence still tells it
what the tool takes. When a
call fails for another reason, the unknown argument is named in the error as well.

The schema the model sees in `tools/list` stays strict.

## Error sentences

Each problem gets one sentence that names what is allowed:

```
Missing argument 'title'.
Argument 'id' must be an integer.
Argument 'list' must be one of: home, shopping, garden.
Unknown tool 'todo_finish'. Tools: todo_add, todo_list, todo_done, todo_delete, todo_search.
```

heim-mcp returns these as results with `isError: true`. A handler that throws produces a
JSON-RPC error instead, which the client sees and the model does not.

## Eval

A case file lists messages a person might send, the tool calls that should follow, and the
exact reply to each call.

```json
{
  "today": "2026-03-02",
  "cases": [
    {
      "id": "add-with-alias-and-day-word",
      "message": "Put milk on the groceries, for tomorrow",
      "calls": [
        {
          "name": "todo_add",
          "arguments": { "text": "Milk", "list": "Groceries", "due": "tomorrow" },
          "reply": "Added #9 'Milk' to shopping, due 2026-03-03."
        }
      ]
    }
  ]
}
```

Replay mode runs each case against a fresh backend through an MCP client over an in-memory
transport, and compares each reply to the golden text. It needs no model and runs in CI on
every push. From a built clone:

```sh
npx heim-mcp-eval --replay
```

Model mode sends each message to an OpenAI-compatible `/chat/completions` endpoint, such as
llama.cpp, LM Studio, Ollama or vLLM, with the tools from the server's `tools/list`. It
compares each call after the validator's corrections, ignores extra read-only lookups, and
skips cases marked `replay_only`. A call the server turns away at the argument check does not
count: the model reads the error and may retry, and only the calls that ran are scored. Each
case line also shows what the check corrected (`list "Groceries"→"shopping"`) and which calls
it rejected, and a `calls:` line totals them. Set
`OPENAI_API_KEY` if the endpoint needs a key, and `--reasoning-effort none` to turn thinking
off on a server that supports it.

```sh
npx heim-mcp-eval --base-url http://localhost:8080/v1 --model qwen3-30b-a3b
```

`--plain` runs the same cases against the same tools with the argument check of a plain MCP
server: unknown keys dropped, everything else checked against the schema as sent, and a miss
answered with the SDK's `Input validation error` text. The difference between the two scores
is what heim-mcp's corrections and error sentences are worth for that model.

```sh
npx heim-mcp-eval --base-url http://localhost:8080/v1 --model qwen3-30b-a3b --plain
```

`--runs` runs every scored case several times, each run with its number as the seed. One run
gives one number and no spread, so a difference of one case between two conditions is not yet
evidence.

```sh
npx heim-mcp-eval --base-url http://localhost:8080/v1 --model qwen3-30b-a3b --runs 5 --temperature 0.7
```

Each case line then starts with its pass rate (`3/5`) and gives why the first failing run
failed. The summary lists the score of each run, then their mean and range. At temperature 0 a
server may answer every run the same; the eval says so when `--temperature` is 0.

Every case line in model mode ends with the tokens the endpoint reported and the seconds its
requests took (`[220 tokens, 1.0 s]`, a mean over several runs), and a `usage:` line totals
them. `heim-mcp-eval --help` lists every option.

Three options change what the model sees, to find where heim-mcp starts to matter:
`--no-descriptions` removes the argument descriptions, `--extra-tools` adds six household tools
(eleven in all), and `--history` puts twelve earlier turns of chat before each message.
Four options try a tool design: `--title-hint` describes `todo_add`'s title as the item only,
and `--title-example` adds an example to that; `--id-hint` describes the id of `todo_done` and
`todo_delete` as one to look up, never to guess; `--title-lookup` lets those two take a title
instead of an id.
`--cases eval/nl-cases.json` runs the cases in Dutch. `eval/impossible-cases.json` holds
requests the tools cannot do; model mode prints what ran and the model's answer for each,
without scoring them.

### Eval your own tools

`--backend` runs the same eval against your tools, in both modes. It takes a module whose
default export makes a `ToolBackend`. heim-mcp-eval calls it once per case with the case
file's date, so every case starts from the same state.

```js
// examples/stock/backend.js
import Type from "typebox";
import { ToolError } from "heim-mcp";

export default function createBackend() {
  const stock = new Map([["rice", 2]]);
  return {
    tools: () => [/* stock_set, stock_get */],
    call(name, args) { /* returns the text the model reads */ },
  };
}
```

The case file's `system` is the system text for model mode, with `{today}` replaced by the
date. Replay the shipped example in CI to hold your tools' replies and error sentences still:

```sh
npx heim-mcp-eval --replay --backend examples/stock/backend.js --cases examples/stock/cases.json
```

Drop `--replay` and add `--base-url` and `--model` to score a model on them. `--plain`,
`--runs`, `--no-descriptions`, `--extra-tools` and `--history` work with any backend. The four
tool-design options rewrite the demo's todo tools, so heim-mcp-eval refuses them with
`--backend`. `runEval(file, model, makeBackend)` does the same from your own test suite.

### Gate on a model's score

Replay holds the tools' replies still. It cannot tell you that a new description made a model
worse. `--save` writes a model's score to a file, and `--baseline` compares a later run with it:

```sh
npx heim-mcp-eval --model qwen3.5-2b --runs 5 --temperature 0.7 --save scores/qwen3.5-2b.json
# change a tool, then:
npx heim-mcp-eval --model qwen3.5-2b --runs 5 --temperature 0.7 --baseline scores/qwen3.5-2b.json
```

```
baseline: mean 2.3/3 cases over 4 runs, range 2 to 3 (model small)
worse:  done 4/4 → 0/2
better: delete 1/4 → 1/2
gate FAIL: mean 1.5 is below the baseline's lowest run, 2.
```

The gate fails when the run's mean is below the lowest run of the baseline, so the baseline's
own spread is the tolerance and there is no threshold to tune. A baseline of one run has no
spread: save it with `--runs`. With `--baseline` the exit code is the gate's: 0 when it
passes, 1 when it fails. The gate needs a model endpoint, so this repository's CI on GitHub
runs replay only; run the gate on a machine that serves the model.

### Results

The demo has 23 cases: 17 are scored in model mode and 6 are `replay_only`. Replay passes
23 of 23. Model mode, with and without `--plain`, thinking off, on oMLX 0.7.3 on an Apple
M4 Pro:

| Model | Plain MCP server | heim-mcp |
| --- | --- | --- |
| Qwen3.5-2B (MLX 4-bit) | 10/17 | 10/17 |
| Qwen3.5-4B (MLX 4-bit) | 15/17 | 15/17 |
| Qwen3.5-9B (MLX 4-bit) | 17/17 | 17/17 |
| Qwen3.8-27B (UD-Q4_K_M) | 17/17 | 17/17 |

Measured with `heim-mcp-eval` on 2026-10-28. Each score is one run at temperature 0 on 17
cases: treat a difference of one case as no difference until `--runs` shows that it holds.
Recent Qwen models send arguments the schema accepts, so on
these cases heim-mcp adds nothing. What the small ones miss is meaning: the whole sentence as
the title, or a guessed id instead of a lookup. heim-mcp scores higher for the 2B when the
tool definitions have no descriptions (13 against 12 of 17) or there are 11 tools (10 against
9). [docs/eval-findings.md](docs/eval-findings.md) has each condition and what changed.

## Designing tools small models can call

What the 2B and 4B still miss is meaning, and the tool definitions moved that more than any
argument check. Measured with the eval options above (details in
[docs/eval-findings.md](docs/eval-findings.md#tool-design-2026-10-28)):

- **Say what goes in a free-text argument.** Describing `title` as "Only the thing to do,
  without the list or the date." instead of "What to do." took the 2B from 10 to 13 of 17 and
  the 4B from 15 to 16: they stopped sending "Put milk on the groceries" as the title.
- **Leave examples out of argument descriptions.** The 2B copied one: it added "Bread" for
  "Zet melk op de boodschappen".
- **Let the model name the thing instead of its id.** "Never guess the id" in a description
  changed nothing; a `todo_done` that also takes a title fixed both cases where the 2B sent
  id 1 for "Mark the kettle as done".

## Why these rules

The rules come from heim, a private assistant for one
household that runs on a local model with eleven tools.

- Its users write Dutch and English, so every parser accepts aliases in both.
- Small models get nested arguments wrong more often than they get a second tool call wrong,
  so arguments are flat.
- Over stdio, stdout carries the protocol. One `console.log` corrupts the stream, and the
  client reports a parse error far from the cause.
- An OpenAI-compatible assistant message that calls a tool often has no `content` key at all.
  The eval's model loop treats it as absent.
- A delete without `destructiveHint` gets the same trust from a client as a read.

## Privacy

A tool's reply goes into the context of the client's model. With Claude Desktop that is
Anthropic's API. With a local model it stays on your machine. heim-mcp makes no network
calls of its own.

## Develop

```sh
npm ci
npm run typecheck && npm run lint && npm run format:check && npm test && npm run build
npx heim-mcp-eval --replay
```

No test touches the network, spawns a process or starts a server.

## License

MIT
