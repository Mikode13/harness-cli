# @mikode13/harness-cli

An interactive command-line consumer for [`@mikode13/harness`](https://github.com/Mikode13/harness).
It provides a terminal experience for the harness's plan → execute → review workflow while
keeping provider orchestration in the harness library and terminal concerns in this project.

## Status

Releases are published to npm as `@mikode13/harness-cli` and install the `uro`
command. By default the interactive session runs the harness workflow: OpenAI's Codex plans and
executes, and Anthropic's Claude reviews the result. `--agent` replaces the workflow with a single agent
and accepts an optional model and reasoning effort. The `single-turn` command executes exactly
one agent, named with `--agent`, and exits. The command line, the single-turn stdout contract,
and the exit codes are the stable interface described in [Releases](#releases).

The CLI executes locally through the harness's Codex and Claude Agent SDK adapters: both
`--agent` values and the default workflow run on the providers' SDKs and the login each has, such
as a subscription, not on API keys of this application.
It does not connect to `harness-api`, keep an application-managed conversation store or resume
a conversation on another device. The model API path available in the harness library is not
exposed by this CLI yet.

[Server mode](https://github.com/Mikode13/harness-cli/issues/18) and
[local conversation storage](https://github.com/Mikode13/harness-cli/issues/21) are planned.
The target design keeps local and server histories independent; it does not promise automatic
synchronization. The shared product scope and flows live in
[`harness-docs`](https://github.com/Mikode13/harness-docs).

## Install

The CLI supports Node.js 22.x (22.13 or later), 24.x and 26.x (26.4 or later). Install the command globally and start the
interactive session. Local execution follows the harness's macOS and Linux support; the planned
remote client is how Windows will be supported without running the harness there.

```sh
npm install --global @mikode13/harness-cli
uro
```

A CI job can run a pinned major version without a global install:

```sh
npx --yes @mikode13/harness-cli@2 single-turn --agent anthropic "$prompt"
```

pnpm works the same way, with `pnpm dlx` in place of `npx`. Installing globally with
`pnpm add --global` also needs pnpm's global bin directory on `PATH`, which `pnpm setup`
configures; without it pnpm fails with `ERR_PNPM_GLOBAL_BIN_DIR_NOT_IN_PATH`.

Type a request at `>`. Press Ctrl+C while an agent is running to cancel that turn and return
to the prompt. A failure that no later turn can recover from ends the session with exit code `1`.
Press Ctrl+C twice within three seconds while idle, or Ctrl+D, to exit. With the output in a pipe,
Ctrl+C also reaches the program that reads it, and the session closes when that one ends: use
`uro | tee -i session.log` to cancel only the turn. Piped input
is read one prompt per line, and the session ends once the last one is answered.

An agent that needs an approval or has a question asks at the prompt. The two Agent SDKs this
version runs have permission systems of their own and never ask there. With piped input, or with the
output redirected, nobody can answer: an approval is denied, and the agent decides what it asked.

The configured Codex and Claude SDKs need valid credentials in the environment used to run
the CLI. Permission bypass is disabled by default; both the interactive session and single-turn
runs enable it with `--auto-approve`, described below.

## Commands

`uro` without a command starts the interactive session. A command runs a single task
and exits, which is how the application is used from a script or a CI job. An unknown command is
rejected with exit code `2`.

Options given without a command configure the interactive session:

```sh
uro                                # the plan → execute → review workflow
uro --agent anthropic --model sonnet  # every prompt goes to one agent
```

Without `--agent`, the session runs the workflow. With `--agent`, every prompt goes straight to
that agent, which suits a simple task, trying a model, or working while the other provider is out
of quota. The session rejects `--model` and `--reasoning-effort` without `--agent`, because the
workflow chooses its own models, and rejects a prompt argument, because prompts are typed at `>`.

## Agent options

| Option               | Values                                                                                                               | Default                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `--agent`            | `anthropic`, `openai`                                                                                                | Required by `single-turn`; the session runs the workflow      |
| `--model`            | Anthropic: `haiku`, `sonnet`, `opus`, `fable`. OpenAI: `gpt-6-astra`, `gpt-5.6-sol`, `gpt-5.6-luna`, `gpt-5.6-terra` | `opus` on Anthropic, `gpt-5.6-sol` on OpenAI; needs `--agent` |
| `--reasoning-effort` | `low`, `medium`, `high`, `xhigh`, `max`; OpenAI also accepts `ultra`, except on `gpt-5.6-luna`                       | `high`; needs `--agent`                                       |
| `--auto-approve`     | Flag                                                                                                                 | Disabled                                                      |

The accepted models and reasoning efforts come from `@mikode13/harness` 15.0.0, which rejects any
other value with exit code `2`.

`--auto-approve` maps to the provider's permission-bypass mode: the agent may modify files and run
commands without asking, with the credentials and network access of the environment it runs in.
Pass it only when both the workspace and the whole prompt are trusted. Never combine it with
content an outside contributor controls, such as the diff of a pull request from a fork:
instructions hidden in that content could make the agent run commands with the job's secrets, and
a disposable checkout does not protect them.

## Single-turn runs

The `single-turn` command runs exactly one turn and exits:

```sh
uro single-turn --agent anthropic "Review this diff and answer APPROVE or REQUEST_CHANGES."
```

`--agent` is required. A single-turn run never falls back to a default agent, so the caller
always states which provider the run will spend.

Without `--auto-approve`, nobody is present to grant a permission the agent requests, and the
[harness decision log](https://github.com/Mikode13/harness/blob/main/docs/decisions.md) records
that such a run can stall instead of failing. Put what the agent needs, such as the diff, in the
prompt instead of asking it to run commands, and give the CI job a timeout, such as
`timeout-minutes` in GitHub Actions: the `SIGTERM` sent when it expires cancels the run.

Short prompts can be passed as one quoted argument. Build larger or generated prompts in a file
and pass `--prompt-file` instead:

```sh
uro single-turn --agent anthropic --prompt-file ./review-prompt.txt
```

The file is read as UTF-8. Use `--prompt-file -` to read the prompt from stdin:

```sh
cat review-prompt.txt | uro single-turn --agent anthropic --prompt-file -
```

The positional prompt and `--prompt-file` are mutually exclusive. A prompt file avoids shell
quoting and operating-system argument-size limits, so it is the preferred form when the prompt
contains a diff or other generated content. The file path is resolved from the current working
directory. This option applies only to `single-turn`; the interactive session continues to read
prompts from its terminal.

### Output contract

stdout carries the JSON result and nothing else:

```json
{
	"response": "REQUEST_CHANGES: the retry policy is untested",
	"tokens": {
		"inputTokens": 1243,
		"readCacheTokens": 10800,
		"writtenCacheTokens": 0,
		"outputTokens": 812
	},
	"duration": 47
}
```

The four counts do not overlap: `inputTokens` leaves out what the provider read from or wrote to
its cache. `tokens` is `null` when the provider did not report the run's usage, which is not a
free run.

Progress events, warnings, and failures are written to stderr, so the result survives a pipe:

```sh
verdict=$(uro single-turn --agent anthropic "$prompt" | jq -r .response)
```

The exit code is `0` when the agent answered, `1` when the run failed, and `2` when the command
line itself was rejected. `SIGINT` and `SIGTERM` cancel the run, which lets a cancelled CI job
stop the provider call instead of waiting for it.

## Architecture

[`docs/architecture.md`](docs/architecture.md) is the authoritative current description of
this application's responsibilities, dependency direction, public contracts, and interactive
and single-turn flows. Update it in the same pull request when a change moves one of those
boundaries.

## Uróboros terminal UI preview

From a checkout on Linux or macOS, use Node.js 26.x (26.4.0 or later) and pnpm.
The command compiles the Solid components and starts OpenTUI with native FFI enabled.

```sh
pnpm install --frozen-lockfile
pnpm tui
# To use a specific provider:
pnpm tui --agent codex
```

The preview uses `@mikode13/harness@13.3.0`. The default runs its Agent SDK orchestrator
with the existing SDK credentials. Use `--llm` to run the phased orchestrator with the model
APIs and their API keys, billed by the providers. To run one model API agent in the current
checkout, use `pnpm tui --llm --agent openai` or `pnpm tui --llm --agent anthropic`.
Both modes accept the earlier provider spellings `codex` and `claude`.

- Ctrl+N opens a local chat. F2 switches chats and preserves their drafts. Each chat has its
  own agent and session ID. All chats share one checkout and one active run at a time.
- F3 or a click jumps to a prompt. F4 opens its ordered run record, including tool diffs,
  decisions, delegate origins and final results. During a run, the activity panel tracks each
  delegated worker separately.
- Answer model API questions in the response panel. Click a choice or type an answer. Tool
  approvals require an explicit **Approve** or **Deny**.
- F5 previews the workspace changes between the current history head and the selected prompt's
  before/after target. Enter confirms when idle. Select how to handle recorded commits. Reset
  is offered only when the recorded upstreams establish that the affected commits are unpublished.
  The result lists files or branches the core left alone. SDK edits have no harness history target.
- Ctrl+C cancels the active run or exits when idle. Chats and their run records live in memory
  for this preview. The model API file history is stored on disk by the harness.

## Development

Development uses Node.js 26.4.0 (see `.nvmrc`). Install dependencies, build the application, and start the
interactive session from the checkout:

```sh
pnpm install
pnpm run build
pnpm start
```

Validate a change with:

```sh
pnpm run check
pnpm test
pnpm run test:tui
pnpm run build
pnpm run pack:check
```

`pnpm test` runs the unit suite and the integration suite, and neither contacts a provider. The
integration suite drives the command line through the real `@mikode13/harness`, replacing only
the Claude and Codex SDKs, and the terminal for the interactive session, with deterministic
fakes under `tests/support/fakes/`. Coverage is available with `pnpm run test:coverage`.
`pnpm run pack:check` builds the package and verifies that the tarball contains exactly the
compiled JavaScript, the README, the license, and an executable `uro` entry point.

## Releases

Releases are automatic. After CI passes on `main`, `.github/workflows/release.yml` runs the
MiKode release workflow: semantic-release derives the version from the squash commits since the
previous release, publishes it to npm with provenance through Trusted Publishing, and creates the
`v<version>` tag and a GitHub Release. `package.json` stays at `0.0.0-development`.

The Trusted Publisher on npmjs.com is registered for the package `@mikode13/harness-cli`, the
repository `Mikode13/harness-cli`, the workflow filename `release.yml`, and the environment
`npm` that the release job declares. Its allowed actions must include `npm publish`, because a
new configuration allows only `npm stage publish` while semantic-release publishes directly. npm
validates none of these fields when they are saved, so a mismatch first appears as a `404` from
the OIDC token exchange in the release job.

A `fix` releases a patch, a `feat` a minor version, and a breaking change a major version. The
command line, the single-turn stdout fields, and the exit codes are the public contract, so
changing or removing any of them is a breaking change.

## License

This project is source-available under the MIT License with the
[Commons Clause License Condition v1.0](https://commonsclause.com/). See
[`LICENSE`](./LICENSE) for the complete text. It is not OSI open source: the Commons Clause
restricts selling the software or a service whose value derives substantially from it.
