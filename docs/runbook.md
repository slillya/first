# Runbook: the data pipeline on a Mac with an external drive

This is the order of work for a MacBook with an external SSD named `DezeignerV1`. The data folder is `/Volumes/DezeignerV1/data` and the budget is about 500 GB (`docs/dezeigner-master-plan.md`, section 14; layout in section 14 and `docs/design-reviewer-plan.md`, Phase 3).

Everything so far was built and tested on a Linux machine. Nothing has been run on a Mac, no real crawl has been run, and no model has sat the exam. Each step below says what the code is meant to do; the last section lists what is unproven. Times are "not measured" unless a number is given.

Run every command from the repository folder. Use one terminal and set the data folder once:

```bash
export DEZEIGNER_DATA=/Volumes/DezeignerV1/data
```

The commands read `DEZEIGNER_DATA` (or `--data <dir>`). Without either they use `./data` inside the repository, which is git-ignored but is the wrong place for 500 GB.

## 1. Prepare the drive and the data folder

1. Format the drive as APFS in Disk Utility (Erase, Format: APFS, Scheme: GUID Partition Map). Name it `DezeignerV1`. This erases the drive. exFAT, FAT and NTFS are not recommended: slow with many small files, no links, weak crash safety, and NTFS is read-only on a Mac.
2. Use a fast port and a cable rated for the drive.
3. Create the folder and the private folders:

```bash
mkdir -p /Volumes/DezeignerV1/data/owner /Volumes/DezeignerV1/data/inbox
```

Do not put the data folder in iCloud Drive, Dropbox, OneDrive or Google Drive, or in the repository. A synced folder corrupts a live database.

Expect: `ls /Volumes/DezeignerV1/data` shows `owner` and `inbox`. If the drive is not listed under `/Volumes`, the cable, port or format is the problem; try another port, and check it appears in Disk Utility.

## 2. Install

```bash
node -v          # needs 22.5 or newer
npm install
```

Expect: `npm install` ends without errors. Not measured. If Node is older, install Node 22 (for example `brew install node@22`) and open a new terminal. If `npm install` fails on the network, check the proxy settings and run it again; it resumes.

## 3. Doctor

```bash
npm run doctor
npm run doctor -- --json          # the same, as JSON
npm run doctor -- --deep          # also checks the bundle's vector file against its recorded hash
```

Expect one line per check (`OK`, `WARN`, `FAIL` or `SKIPPED`) and, under anything not ok, a line starting `->` with what to do. The exit code is 1 if any check fails. It checks Node and SQLite full-text search, dependencies, that the CAD kernel starts, the data folder (writable, free space, not in a synced folder, file-system type), the collector's own checks, Claude Code and its flags, the database and bundle if they exist, memory, and `python3`. It never prints a key, only whether one is set.

Optional addresses, checked only when given:

```bash
npm run doctor -- --embed-url http://localhost:11434/v1 --embed-model nomic-embed-text
npm run doctor -- --llm-url http://localhost:11434/v1
```

(`DEZEIGNER_EMBED_URL`, `DEZEIGNER_EMBED_MODEL` and `DEZEIGNER_LLM_URL` do the same. They are read by doctor only; `npm run embed` takes its own `--base-url`.)

If it fails: do what the line under it says, then run it again. Do not start a long step while a data-folder check fails. The macOS file-system and drive checks have only been tested against sample output, not on a Mac, so if they look wrong, check by hand with `diskutil info /Volumes/DezeignerV1`.

## 4. A small trial collect, then the full one

Look first at what exists and what it may fetch:

```bash
npm run collect -- list                      # sources, whether live-tested, licence position
npm run collect -- doctor --online           # seed lists, and one robots.txt request per source
npm run collect -- all --dry-run             # network-free: prints what would be fetched
```

The terms of each source are in `docs/dezeigner-sources.md`. A denylist inside the collector refuses hosts whose terms forbid collection. Rows there are marked unconfirmed until a package opens the page and reads the terms; read the row before you run that source. Sources marked opt-in are skipped by `all` and run by name only.

Trial, one source, a handful of files:

```bash
npm run collect -- nasa --limit 5
npm run collect -- status                    # per source: ok, failed, robots-refused, bytes
```

Expect: files under `$DEZEIGNER_DATA/raw/<source>/` and lines in `manifest.jsonl`. Time: not measured.

Then the full run, which fetches every source that is not opt-in, one after another. A failing source does not stop the others; the exit code is 1 if any errored. It can be stopped and started again: items already stored are skipped.

```bash
npm run collect -- all
```

If it fails: a network or proxy error is shown per source; run `npm run collect -- doctor --online`. A source with many `robots-refused` is the site saying no; leave it. If the disk fills, stop, free space, and rerun. Real crawls have not been run, so expect to meet cases the tests did not.

Set `DEZEIGNER_CONTACT` (an address or page where the site can reach you) if you want it appended to the User-Agent.

## 5. The hand-download inbox

For sources the collector must not fetch (terms bar robots), download the file yourself and put it in `$DEZEIGNER_DATA/inbox/`. Beside each file add `<name>.license.txt`: the first line is the licence, the rest is a note. Without it the licence is recorded as "owner-supplied, private".

```bash
npm run collect -- inbox
```

Expect: each file moved into the content-addressed store with a manifest line, source `inbox`. This step makes no network requests. Only unit tests have run it.

## 6. Ingest

```bash
npm run ingest -- --dry-run                  # plans; creates no database
npm run ingest -- --time-limit 60
```

Reads `manifest.jsonl` and writes `dezeigner.sqlite` in the data folder. Items already in the ledger (same content hash, handler and handler version) are skipped, so rerunning is cheap. A failed item is recorded and the run goes on; it is tried again until it has failed 3 times, then only with `--retry-errors`. `--time-limit S` is the seconds allowed for one model file (default 30); an item that timed out is retried with `--retry-errors` or a larger limit. Other flags: `--source <id>`, `--limit N`, `--force`, `--max-model-mb N`, `--max-triangles N`.

Expect a summary line per handler with ok, skipped, already done and failed counts. Time on a large collection: not measured. If it exits with "data folder does not exist", the drive is not mounted or `DEZEIGNER_DATA` is not set in this terminal.

## 7. Embed

Needs a local server with an OpenAI-compatible embeddings endpoint (Ollama or LM Studio). Start it, pull an embedding model, then:

```bash
npm run embed -- --base-url http://localhost:11434/v1 --model nomic-embed-text
```

Fills vectors for chunks that have none; it can be stopped and rerun. It refuses to mix models or dimensions: to change model, use `--reembed`, which replaces every vector. Other flags: `--batch N`, `--limit N`, `--data <dir>`. A key, if the server wants one, is read from `EMBEDDINGS_API_KEY` or `OPENAI_API_KEY`. Time: not measured. If it cannot connect, run `npm run doctor -- --embed-url <same address>`.

## 8. Bundle and verify

```bash
npm run bundle
npm run bundle -- --verify
```

`bundle` packs the database, writes `dezeigner.vec` and `bundle-report.json` with counts, sizes and query timings measured on the built file. `--verify` checks the vector file against the hash recorded at build time and exits 1 on a mismatch. The timings in the plan come from a synthetic bundle on the Linux machine; a real one has not been built. `npm run doctor -- --deep` runs the same verification.

If verify fails, run `npm run bundle` again; the vectors in the database are kept.

## 9. Bench and scoreboard

```bash
npm run bench                  # the deterministic solvers against the published keys
npm run scoreboard             # how far each part has been checked
```

Both need no network, database or drive. Each exits 1 if a built board is red. They ran on the Linux machine; they are expected to behave the same on a Mac.

## 10. The exam

The exam lets a model solve the project's problems with and without the calculation tools and scores the answers against the published keys (`benchmark/exam/README.md`). The absolute score means little, because the problems come from public course material; compare the two modes on the same set.

With the Claude Code subscription (signed in once by running `claude`):

```bash
npm run bench:agent -- --client claude-code --limit 5       # a trial
npm run bench:agent -- --client claude-code                 # with tools
npm run bench:agent -- --client claude-code --no-tools      # without, same --out folder
```

Results go to `benchmark/results/` (git-ignored); the final table shows both modes. `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed for the child process, but unset them in this terminal anyway so nothing else bills the key.

When a usage limit is reached the run stops cleanly with exit code 2 and says to rerun with `--resume`. Wait for the limit to reset, then add `--resume` to the same command; finished problems are skipped. Time and number of requests per run: not measured.

Before the first problem it runs `claude --help` and `--version` and stops, naming any flag it needs that is missing. On the Linux machine, doctor found Claude Code 2.1.347 whose `--help` does not list `--max-turns`, so this preflight would stop there; update Claude Code or see the note under "Not yet proven".

With a local model (Ollama, LM Studio or llama.cpp):

```bash
npm run bench:agent -- --client openai --base-url http://localhost:11434/v1 --model <name>
npm run bench:agent -- --client openai --base-url http://localhost:11434/v1 --model <name> --no-tools
```

The model must support tool calls. If the machine's memory is small, doctor says which sizes should fit (a rule of thumb only).

## 11. Using the tools inside Claude Code

`.mcp.json` declares a server named `dezeigner`, started with `npx tsx server/mcp/server.ts`. Its data folder comes from `DEZEIGNER_DATA`, and the file sets it to `./data`. To use the drive, either start Claude Code from a terminal where `DEZEIGNER_DATA` is exported and change the `env` line in `.mcp.json` to match, or edit that line to the full path (do not commit that edit).

```bash
cd /path/to/repository
claude
```

Approve the project server when asked, and check with `/mcp` that `dezeigner` is connected. If it is not, run `npx tsx server/mcp/server.ts` by hand: it should wait silently on standard input; any error is printed to the terminal. No Mac session has been run.

## 12. Back up the private `owner/` folder

`owner/` holds your shop profile, past projects and notes. It is never committed, and nothing else holds a copy. Back it up to a second place that is not a cloud-synced copy of the live folder:

```bash
rsync -a /Volumes/DezeignerV1/data/owner/ /path/to/backup/owner/
```

Do it after any session where you added to it. The rest of the drive can be rebuilt from the sources, slowly; `dezeigner.sqlite` and `dezeigner.vec` are worth copying too once built (stop other steps first). Restoring is the same command with the two paths swapped. The plan's backup advice is in section 14 ("The bundle is the product, so it needs a backup"); no backup tool exists in the repository.

## Not yet proven

Run only on the Linux build machine, or not at all:

- Everything on a Mac: `npm install`, doctor's macOS paths (`mount`, `diskutil info`, iCloud and Desktop/Documents checks), the drive and its file system, Claude Code on a Mac.
- Any real crawl. Collectors are tested against stubs; most sources are marked "NOT live-tested" in `npm run collect -- list`, and the source terms in `docs/dezeigner-sources.md` are unconfirmed until read.
- The inbox step beyond unit tests.
- Ingest and embed on real collected data, and their running times. The embed command has only been run against a stand-in server.
- A real bundle: timings in the plan come from a synthetic one.
- The exam with any client. All three clients are tested against stubs. The Claude Code flags come from documentation. The shape of its JSON result is assumed. The JSON output lists no tool calls, so tool use is not recorded for that client. Doctor on the Linux machine found that Claude Code 2.1.347's `--help` does not list `--max-turns`, so the preflight would refuse to start there (not yet known whether the flag still works).
- The exam with a local model, and any figure for how a model scores.
- `.mcp.json` inside Claude Code on a Mac.
- Backing up `owner/`: the command above is plain `rsync`, not tested here.
- Doctor itself: tested with faked machines and on Linux only.
