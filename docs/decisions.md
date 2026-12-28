# Decisions

## Keep the terminal consumer in its own repository

**Decision:** maintain the interactive command-line consumer as `@mikode13/harness-cli`, a
separate application repository that depends on `@mikode13/harness`.

**Context:** the harness package defines provider-agnostic agent contracts and orchestration.
Terminal input, progress rendering, process lifecycle, and provider composition are consumer
concerns; keeping them separate prevents a specific CLI interaction model from becoming part of
the published library seam.

**Consequences:** the CLI can evolve its command-line experience independently and can serve as a
real consumer of the public harness API. It must track released harness versions and own the SDK
credentials, provider configuration, and terminal-specific tests it needs.

## Make single-turn runs the automation surface

**Decision:** expose non-interactive work as named commands and start the interactive session
when no command is given. The first command, `single-turn`, runs one turn and exits, requires
`--agent` to name the single agent that runs, and prints the result to stdout as JSON while every
other output goes to stderr.

**Context:** the first automated consumer is a pull request reviewer running in CI. That consumer
needs one agent with an explicit prompt rather than the planner → executor → reviewer workflow, a
result it can parse without scraping terminal output, and an exit code it can fail the job on.
Making `--agent` required keeps provider spend an explicit decision of the caller and leaves room
for further agents without changing the invocation shape.

A bare positional prompt would make every future command ambiguous with a prompt, and a command
named after the transport, such as `cli`, or after a generic action, such as `run`, would not
distinguish this mode from the interactive session, which also runs agents. `single-turn` reuses
the harness vocabulary of turns. Dispatching on the command rather than on the presence of any
argument keeps options without a command available for configuring the interactive session.

**Consequences:** stdout is a published contract whose fields are listed explicitly, as recorded
in "List the `AgentResponse` fields explicitly on stdout". The interactive session and the
single-turn run share the agent contract and the progress formatter but not their composition, so
the interactive workflow can change without breaking automation. A prompt too large for a single
shell argument must be assembled by the caller, since the run does not read stdin.

## List the `AgentResponse` fields explicitly on stdout

The token fields named in this entry were replaced by a `tokens` object; see
[Follow the harness's provider names and token counts](#follow-the-harnesss-provider-names-and-token-counts).

**Decision:** `serializeResponse` destructures the fields of the output contract (`response`,
`inputTokens`, `outputTokens`, and `duration`) and serializes only those, rather than calling
`JSON.stringify` on the whole `AgentResponse`.

**Context:** serializing the whole object would silently swallow every property the harness adds
to `AgentResponse` later: it would reach CI consumers without anyone in this repository deciding
to publish it, including internal or bulky fields.

**Consequences:** the output changes only when this CLI changes it. A property the harness adds
stays out until it is added here deliberately, and a field renamed or removed in a harness major
release breaks compilation instead of silently changing the output. A unit test pins that no
other field is published.

## Enable permission bypass with an explicit flag

**Decision:** permission bypass is enabled per run with the `--auto-approve` option instead of the
`HARNESS_AUTO_APPROVE` environment variable. It stays disabled unless the option is passed.

**Context:** every other setting of a run, such as the agent, the model, and the reasoning effort,
is an option of the command, and a CI job passes configuration the same way it passes the prompt.
A flag keeps the setting in one mechanism and makes it visible in the command line that uses it.

**Consequences:** a bypass appears in shell history and CI logs next to the command that enabled
it, rather than in an environment set elsewhere. Copying a command also copies its bypass, so
examples and shared scripts include `--auto-approve` only when both the workspace and the prompt
are trusted; a prompt that carries an outside contributor's content, such as a pull request diff,
is not. The interactive session accepts the same flag.

## Share the agent options with the interactive session

**Decision:** the interactive session accepts the agent options of `single-turn`. Without
`--agent` it runs the orchestrator; with `--agent`, every turn goes to that agent with the
selected model and reasoning effort. `--model` and `--reasoning-effort` without `--agent` are
rejected with exit code `2`.

**Context:** the orchestrator is the wrong tool for a simple task or for trying a model, and it
cannot run while one of its providers is out of quota. One option vocabulary for both modes
keeps a command line meaningful in either. `--agent` keeps its `single-turn` meaning of one
agent: the harness can also run every orchestrator role on one provider, but selecting that with
`--agent` would give the same option two meanings, so it is deferred to its own option. The
orchestrator chooses its models per role, so ignoring `--model` there would misreport what runs.

**Consequences:** `src/agentOptions.ts` parses the shared options and each mode applies its own
rules on top. The orchestrator's models are not configurable from the command line, and running
the whole workflow on one provider needs a new option, which can be added without changing the
existing ones.

## Publish the CLI to npm as `harness-cli`

The command's name in this entry was replaced by `uro`; see
[Install the command as `uro`](#install-the-command-as-uro).

**Decision:** publish `@mikode13/harness-cli` to npm through the MiKode automated release
workflow, starting at `1.0.0`, with `harness-cli` as its command. The package ships only the
compiled JavaScript.

**Context:** the pull request reviewer runs in CI, where installing a pinned version from npm is
simpler and more reproducible than building this repository. The MiKode publication standard has
no automated `0.x` channel, so the first automated release of an unpublished package is `1.0.0`,
which commits to a stable command-line contract. A command named `harness` is generic enough to
collide with other tools installed globally, while `harness-cli` matches the package name. The
package has no importable API, so declarations would publish a contract nobody consumes, and
source maps would point to sources the package does not ship.

**Consequences:** the command line, the single-turn stdout fields, and the exit codes follow
Semantic Versioning, so changing or removing one requires a major release. npm and the Git tags
hold the version, and `package.json` stays at `0.0.0-development`. A fix in the harness, such as
the one for cancellation during a Claude review (Mikode13/harness#21), reaches users through a
dependency update in a new release of this package.

## Use OpenTUI and SolidJS for the MVP terminal interface

**Decision:** build the Uróboros interactive TUI with OpenTUI and its SolidJS binding
(`@opentui/solid`). Chromium and embedded browser views are outside the MVP. Render chats,
agent activity, approvals and diffs with terminal components. The image inspector can display
an image in a capable terminal or offer to open it externally.

**Context:** the main interaction is reading a conversation while individual session states
and delegate rows update. Solid signals fit that update pattern. The MVP needs to inspect
agent output without starting a browser engine. Memory use for long histories and repeated
inspector visits still needs measurement.

**Alternatives considered:** OpenTUI also offers React bindings. PixelGUI's Chromium WebView
would support interactive web previews, which are outside the agreed MVP scope.

**Consequences:** the terminal dependencies belong to the interactive client. Keep
`single-turn` independent of renderer initialization. Ship the first TUI on macOS and
Linux. Evaluate native Windows remote-client support separately in
[#18](https://github.com/Mikode13/harness-cli/issues/18). Windows compatibility does not
gate the initial TUI release.

The terminal UI is planned to run on Node.js 26.x, from 26.4.0, with a launcher that compiles
Solid TSX and enables OpenTUI's native FFI. Neither exists yet:
[#25](https://github.com/Mikode13/harness-cli/pull/25) adds them and records why. Until it
merges, the CLI supports Node 22.13+ in the 22.x line and Node 24.x, which the readline and
single-turn commands keep.

See the [TUI implementation issue](https://github.com/Mikode13/harness-cli/issues/13),
[Uróboros mockups](https://github.com/Mikode13/harness-cli/issues/23) and
[OpenTUI Solid documentation](https://opentui.com/docs/bindings/solid/).

## Install the command as `uro`

**Decision:** the package installs one command, `uro`, in place of `harness-cli`. The package
keeps its name, `@mikode13/harness-cli`, and the repository keeps `Mikode13/harness-cli`: the
product is Uróboros, `uro` is its command, and neither name changes the project's. `scripts/pack-check.mjs` and the integration suite fail
if the package installs any other command.

**Context:** the maintainer decided on 2026-12-01 that the system is called Uróboros and that its
command is the short `uro`; that product decision is recorded in
[harness-docs](https://github.com/Mikode13/harness-docs/blob/main/docs/decisions.md#uróboros-names-the-whole-system).
[Publishing the CLI](#publish-the-cli-to-npm-as-harness-cli) had rejected a generic short name
such as `harness` because it could collide with other tools installed globally; `uro` names the
product rather than a generic idea. Tracked in
[#27](https://github.com/Mikode13/harness-cli/issues/27).

**Alternatives considered:**

- **Installing `harness-cli` as a second name for a major version,** so that scripts keep working.
  Rejected by the maintainer on 2026-12-09: the CLI is for the maintainer's own use, so one name
  is enough, and a second one would only have to be removed in another major release.
- **Renaming the package and the repository to Uróboros.** Rejected by the maintainer: only the
  command takes the product's short name.

**Consequences:** the command's name is part of the published contract, so the release is
major. A script or a CI job that calls `harness-cli` must call `uro` instead, or run
`npx --yes @mikode13/harness-cli@<major> single-turn ...`, which runs the package's only command
whatever its name. The PyPI package `uro` installs a command of the same name; the maintainer
accepted that collision, since the CLI is for personal use and that package is not installed.

## Follow the harness's provider names and token counts

**Decision:** with `@mikode13/harness` 15, `--agent` accepts `anthropic` and `openai`, and no
longer `claude` and `codex`. `single-turn` publishes the token usage as a `tokens` object with
`inputTokens`, `readCacheTokens`, `writtenCacheTokens` and `outputTokens`, in place of the two flat
fields, and as `null` when the provider did not report it.

**Context:** this package stayed on harness 1.0.0 while the harness renamed its providers and split
the usage by cache. Its old `inputTokens` counted cached tokens on one provider and not on the
other, and the new one leaves them out on both, so keeping the name with another meaning would
mislead whoever reads it. What a run costs depends on that split. Confirmed by the maintainer on
2026-12-26; tracked in [#11](https://github.com/Mikode13/harness-cli/issues/11).

**Alternatives considered:**

- **Keeping `claude` and `codex` as aliases for a while.** Rejected: the release is already breaking
  for the `uro` command, and its one automated caller, the AI reviewer, pins its version.
- **Two flat fields, with the cache added to `inputTokens`.** Rejected: it hides what decides the
  cost.
- **Zeros for a usage that was not reported.** Rejected: the run would look free.

**Consequences:** the release is major. A caller names `anthropic` or `openai`, and reads
`.tokens.inputTokens` after checking that `tokens` is not `null`.

## Read the end of the input as the user stopping

**Decision:** when stdin ends, the pending prompt and every later one end as an idle Ctrl+C does,
and the session closes with exit code `0`. A turn in progress finishes first. Lines a pipe sends
ahead are kept for the next prompts, and what is typed at a terminal during a turn, with or
without Enter, is dropped, so it never answers an approval asked later. A session is at a terminal
only when both its input and its output are: readline cannot drop a half-typed line otherwise, so
`uro | tee session.log` denies approvals as piped input does.

**Context:** the session asked a closed readline again and again, which filled stderr
([#9](https://github.com/Mikode13/harness-cli/issues/9)). The prompt adapter comes from the
harness's own development CLI, which had solved it.

**Consequences:** a pipe can drive a session, one prompt per line. It can never approve a
destructive call or answer an agent's question: those lines were written before anyone knew what
would be asked, so the approval is denied and the agent decides.

## Let a single turn read one folder, and publish what it read

**Decision:** `single-turn --read-only <folder>` runs the agent with the harness's
`readOnly: { root }`: it can read, list and search that folder, and nothing else. It is refused beside
`--auto-approve`. The JSON of such a run adds `filesRead`, the real paths of the files the agent
opened from that folder, and `compactions`, how many times its context was compacted. Without the
option, the JSON has the same fields as before.

**Context:** the AI reviewer must not let the agent write, so it sent the diff and every reviewed
file in one prompt, which has a size limit that a large pull request passes. Compaction cannot help
a single message: the agent has to read over several steps. The reviewer also has to say what a
review covered, and what the agent says of itself is no evidence of that. Tracked in
[#31](https://github.com/Mikode13/harness-cli/issues/31); the maintainer decided on 2026-12-26 that the
reviewer stays on the Claude subscription, which is why the limit is the one for the Agent SDK.

**Alternatives considered:**

- **Having the caller read the files from the progress on stderr.** Rejected: that text is for a
  person and is not part of the published contract.
- **Publishing the two fields on every run.** Rejected: only the Claude engine names the file a call
  read, so an empty list on `openai` would look like a run that read nothing.
- **Listing the files a search returned.** Rejected: a match shows a line, not the file, so the list
  would claim more than the agent saw.

**Consequences:** the release is a minor one. The option works on `anthropic` only: Codex's read-only
sandbox lets a command read anywhere, and the harness refuses to hold it to a folder. `filesRead`
does not say whether a file was read whole.
