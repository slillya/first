# The agent exam

Lets a language model sit the project's engineering exam, with or without the project's calculation tools,
and scores it against the published keys. `npm run bench` checks the deterministic solvers; this checks a model.

```
npm run bench:agent -- --client claude-code|anthropic|openai [--model m] [--no-tools] [--limit N]
  [--section II] [--problem id[,id]] [--max-turns N] [--out benchmark/results] [--resume]
  [--timeout seconds] [--claude-bin path] [--base-url url] [--api-key-env NAME] [--freeze-exam]
```

Run it once with tools and once with `--no-tools` into the same `--out` folder; the final table then shows
both modes and how many problems each passed. `--set frozen|heldout` chooses the set (default frozen); the two sets are reported separately and never pooled.

## The set

Every problem under `benchmark/problems` that has a published key, passes `npm run bench` and is not
`keySuspect` (`benchmark/private` is never used). `frozen-exam.json` records the ids and a sha256 of what the
model is shown; a test fails and the command refuses to run if the bank drifts from it. After an intended change
to the bank run `npm run bench:agent -- --freeze-exam` and compare only runs made on the same set.

The model sees the statement, the givens with units, and each ask's name and wanted unit. It never sees the key,
the tolerance, the solver block, the notes or the source.

## Clients

- `claude-code`: runs the Claude Code command line in print mode once per problem (prompt on stdin, JSON result,
  `--json-schema` for the answer). Uses the subscription login: `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from the
  child's environment (one line says so). Executable from `--claude-bin`, else `DEZEIGNER_CLAUDE_BIN`, else `claude`.
  Before the first problem it runs `--help` and `--version` and stops, naming the flag, if a flag it needs is missing.
- `anthropic`: Messages API with a tool loop through the project's SDK. Key from `ANTHROPIC_API_KEY`; `--base-url` overrides the address. Default model `claude-opus-5-5`.
- `openai`: `POST <base>/chat/completions` with function tools, for a local model (Ollama, LM Studio, llama.cpp). `--base-url` and `--model` are required;
  `--api-key-env NAME` names the variable holding a key, if the server wants one. Redirects are refused; with a key set the address must be https or local.

Tools offered in every client: `calc_search`, `calc_describe`, `calc_run`, `unit_convert`, `material_list`,
`material_get`, `process_search`, `process_get`. Never `bench_run`, `part_review` or the `kb_*` tools.

### Claude Code flags

Checked against the `--help` text of Claude Code 2.1.347 (saved as `tests/fixtures/claude-help-2.1.347.txt`); no prompt has been sent to it.
Required, or the run stops naming the flag: `--print`, `--output-format`, `--json-schema`, `--mcp-config`, `--strict-mcp-config`,
`--disallowedTools` (plus `--allowedTools` with tools, `--model` when given). Used when `--help` lists them: `--max-turns` (2.1.347 does
not list it, so the run has no turn cap and the per-problem `--timeout` is the bound; each result line records `meta.turnCap`),
`--tools ""` (no built-in tool at all; the name denylist stays as a second layer), `--permission-prompts none`,
`--no-session-persistence`, and `--system-prompt` (the exam's system prompt goes in that argument as `--system-prompt=<text>` and only the problem on stdin;
`--default-system-prompt` prefixes it on stdin instead; `meta.systemPrompt` records which). No shell is involved. `--bare` is never used (its help says the
subscription login is not read in that mode) and `--fallback-model` is never passed; a result that reports another model than the one asked for is a client error, not graded.
`--isolate-settings` passes `--setting-sources project,local`. It is off by default because what it does to the login has not been checked;
without it the owner's user-level instructions, hooks and plugins apply to exam runs.

## Keys are unreachable

The problem files with their keys are in this repository. For `claude-code` the model runs in a new empty
temporary folder outside the repository, only the eight tools are allowed, and the built-in file, shell, search,
web and agent tools are disallowed by name; the project's server is started by absolute path from a temporary MCP
configuration. A test inspects the command line and fails if that stops being true. The API clients have no file access by construction.

## Output

One JSON line per problem in `<out>/<client>__<model>__<mode>__<set>.jsonl`: id, the sha256 of what the model was shown, mode, client, model, answers, grade per
ask, turns, tool calls, time, usage or cost where the client reports it, error if any. `--resume` skips finished
problems (a client error or time-out is tried again, and so is a line whose hash is not the current item's or that has none; the summary leaves such stale lines out and says how many). A usage or rate limit stops the run cleanly (exit code 2) with a
line saying to rerun with `--resume`. Results are git-ignored.

Grading uses the runner's `compare` after converting the model's unit to the asked unit. A unit of another dimension
is a miss labelled `unit`; a missing or non-numeric answer is `no answer`; the others are `wrong value`, `tool error`,
`time-out`, `client error`. The model's own claim of being right counts for nothing. Replies are parsed strictly
and size-capped, never evaluated, never put in a shell command.

## Reading the reply

The prompt asks for the line `FINAL ANSWER`, then the answer as one JSON object on the lines after it, and nothing after that object.
The grader takes the first balanced object after the LAST such line and ignores the rest, so a corrected final answer beats a draft and an example
after the answer is not read. Without the marker, every balanced `{...}` block in the text that has the answer shape is a candidate (no quote-state scan over
the prose, so an inch mark such as 2" does no harm): each ask is decided on its own from the candidates that name it: one candidate is graded; several are graded (the last) only if their values agree within that ask's
tolerance, otherwise that ask is `no answer` with reason `more than one answer` (so a later partial correction of one ask is not lost, and the other asks keep their single value). The result line records whether the marker was used (`marker`). A quantity given twice
in the chosen object with different values is `no answer` (reason `conflicting values`). Claude Code returns the object through its schema, so there the marker is not used.
A reply over 20,000 characters is searched only in its last 20,000 characters, so an answer placed before that much trailing text is not found. A value given as a string is trimmed and accepted only if it is then a decimal number; the result
line records `lenient: ["numeric-string"]` and the summary counts such problems. Unit spellings are normalised before the lookup (N·m, N*m, Nm, °C, µm, mm², mm^2,
%, percent, MPa·m^0.5, MPa√m ...); a unit of another dimension is still a `unit` miss. A temperature-difference ask (`delta_K`, `delta_degC`, `delta_degF`)
accepts K, degC or degF as a difference on the same scale; the result line keeps the unit as given and as read. An answer exactly at the tolerance edge passes (relative slack 1e-9).
A refusal, a reply cut off by an output limit, or Claude Code's `error_max_turns` is `no answer` with a `reason` (`refusal`, `cut off`, `turn limit`), is not graded, and is not retried by `--resume`.
The sha256 on each result line is over the user prompt only; the system prompt (which holds the marker sentence) is not part of it, so result files made before the marker was added stay valid.

## Held-out set

`--set heldout` reads problems from `benchmark/heldout/` (same problem schema, a published key required, no solver needed, so "the solver passes" is not a condition).
It is frozen in `benchmark/exam/frozen-heldout.json` by `--freeze-exam --set heldout`. With an empty or missing folder the command says the set has no problems yet and exits 1.
Entry rules, for the package that fills it:

- problems with published keys, from sources not used to build the catalog;
- entered by an agent that may not edit `src/eng`;
- frozen before any function is written for them;
- statements in our own words.

## What is not verified

- The Claude Code flags are checked against its help text only; nothing has been run through a real login. The shape of its JSON result (`result`, `structured_output`, `num_turns`, `total_cost_usd`, `usage`, `is_error`)
  is likewise assumed; the stub in the tests follows that assumption. The JSON output does not list tool calls, so for `claude-code` the tool-call
  list is recorded as null and only the turn count is known.
- A reply over 20,000 characters is searched only in its last 20,000, so an answer placed before that much trailing text is not found.
- The integrity test (`tests/exam-integrity.test.ts`) is a tripwire against copied answers; it cannot catch an encoded one.
- Two frozen items can be answered by reading a catalog entry (the solid-shaft limit to yield torque ratio, and the square's bending shape factors), so with tools they measure lookup, not calculation.
  The held-out set is the guard against both.
- None of the three clients has been run against a real service; all are tested against stubs.
- The problems come from public course material that a model may have seen in training, so the absolute score is not trustworthy.
- The difference between tools and no tools is measured on problems the project's own solvers already pass, many with a function
  written for that very problem. It is an upper bound on a favourable set, not an estimate for unseen problems. The printed summary says the same.
