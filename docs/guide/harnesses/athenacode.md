# AI-DLC on Athena Code

AI-DLC supports Uracle **Athena Code** through a project-local runtime
projection. The Athena Code wrapper is AI-DLC **2.11.5**, built from the AWS
Labs AI-DLC **2.11.4** source. It uses the shared engine, workflow state, audit
records, stages, and agents; Athena Code-specific files provide the project
command, modes, and hook adapters.

This is a wrapper release, not the AWS Labs 2.11.4 distribution. Athena wrapper
releases are published at the [Athena-enabled fork's Releases page](https://github.com/dogsong-uracle/aidlc-workflows/releases).

## Layout

`aidlc config --harness athenacode` installs the following project surfaces:

- **`.athena/`** — AI-DLC's project-local engine, tools, skills, agents,
  knowledge, scopes, sensors, rules, and the Athena adapter. Athena Code's
  command file is `.athena/commands/aidlc.md`; it directs the host to the
  conductor at `.athena/skills/aidlc/SKILL.md`.
- **`.athenamodes`** — the project Custom Mode definitions for the AI-DLC
  conductor and its 13 other personas. The current projection writes this as a
  whole-file managed surface. Inspect and back up an existing `.athenamodes`
  before setup; keep your own mode definitions separately and review any
  collision reported by `aidlc config` rather than replacing them blindly.
- **`AGENTS.md`** — AI-DLC's marked project-instructions block, shared with
  harnesses that use the same neutral block. Existing instructions outside the
  managed block are preserved by project configuration.
- **`aidlc/`** — the harness-neutral workspace: spaces, intents, project memory,
  audit records, and other workflow data. It is a sibling of `.athena/`.

## Prerequisites

- **Uracle Athena Code** provides the project environment for the command,
  modes, and hooks configured by this wrapper.
- **The native `aidlc` command** is recommended. Install from the Athena-enabled
  fork release as shown below, then configure the project. Bun is not required
  for normal native project setup or workflow commands.
- **Bun** is needed for the versioned manual-copy runtime, which invokes its
  TypeScript tools through Bun. The copy channel is an alternative to the
  native command, not an additional prerequisite for a native install.
- **Athena Code model access** is managed by Athena Code. AI-DLC does not ask
  for a separate provider configuration here or write per-agent model and
  effort overrides for this harness.

A standalone Athena CLI is not required. Configure the project with `aidlc`,
then use Athena Code to open the project and access its project command and
modes.

## Install and configure

### Native channel (recommended)

Install the wrapper release from the fork. Set the release repository so the
installer verifies provenance against the fork, then run setup in your project:

```bash
curl -fsSL \
  https://github.com/dogsong-uracle/aidlc-workflows/releases/latest/download/install.sh \
  -o /tmp/aidlc-athenacode-install.sh
AIDLC_RELEASE_REPOSITORY=dogsong-uracle/aidlc-workflows \
  sh /tmp/aidlc-athenacode-install.sh --yes
cd /path/to/your-project
aidlc config --harness athenacode
aidlc doctor
```

Review any collision or changed-file warning before accepting a refresh. In
particular, `.athenamodes` is a whole-file integration surface, unlike the
marked block AI-DLC adds to `AGENTS.md`.

Open the configured project in Athena Code. Use `/aidlc` to start work, or
select the AI-DLC conductor mode and follow its project instructions. The
project command also provides `/aidlc --doctor`.

### Versioned manual-copy alternative

For an exact wrapper release without a native `aidlc` install, download the
wrapper's `aidlc-copy-runtime-X.Y.Z.tar.gz` from the
[fork Releases page](https://github.com/dogsong-uracle/aidlc-workflows/releases).
Set `RUNTIME_ROOT` to the extracted `runtime/` directory and copy the complete
Athena Code tree and workspace shell into the project:

```bash
mkdir -p your-project/.athena your-project/aidlc
cp -R "$RUNTIME_ROOT/athenacode/.athena/." your-project/.athena/
cp -R "$RUNTIME_ROOT/athenacode/aidlc/." your-project/aidlc/
```

Then run the copied runtime's setup from the project root:

```bash
cd your-project
bun .athena/tools/aidlc.ts config --from "$RUNTIME_ROOT" --harness athenacode
bun .athena/tools/aidlc.ts doctor
```

This adds or updates AI-DLC's managed project integrations. Review an existing
`.athenamodes` before setup, as for the native channel. Do not use generated
`dist/` directories from a checkout as a release runtime.

## What's different on Athena Code

- **Project command and conductor:** the wrapper provides
  `.athena/commands/aidlc.md`, which forwards the user's request to
  `.athena/skills/aidlc/SKILL.md`.
- **Project modes:** `.athenamodes` contains the conductor and the 13 other
  standard AI-DLC personas. Their `read`, `edit`, and `command` groups define
  each mode's configured tool access.
- **Hooks:** configuration merges AI-DLC registrations into the project-root
  `.athena/hooks.json` registry and preserves other registrations. The authored
  entries map `SessionStart` and `Stop` to the lifecycle adapters, `PreToolUse`
  tool calls to the guard adapter, and successful `PostToolUse` writes to audit
  and sensor adapters. `UserPromptSubmit` is not registered or used for human
  presence or approval. Source-level tests cover the projection and mapping;
  Athena IDE discovery and runtime enforcement remain unverified, so do not rely
  on hooks as a security boundary.
- **Human decisions and gates:** AI-DLC records workflow decisions and approval
  results in the project workspace. The wrapper supplies the project command and
  mode definitions; `aidlc doctor` reports project-file status.
- **Model policy:** AI-DLC does not write per-agent model or effort overrides;
  configure model access in Athena Code.
- **Trust and permissions:** no Athena Code project-trust or command-approval
  behavior is asserted here. Review the project and its generated files before
  opening it, and use Athena Code's own trust and permission controls.

## Configuration checks

`aidlc config` installs or refreshes the project files, and `aidlc doctor` reports
their local configuration status, including the root hook registry file. Athena
Code provides the interactive command and permission controls; the doctor check
does not establish host discovery or hook enforcement.

## Next steps

The AI-DLC methodology is the same on every harness. Continue with
[Your First Workflow](../02-your-first-workflow.md), [Phases and Stages](../04-phases-and-stages.md),
and [Scopes, Depth, and Test Strategy](../05-scopes-and-depth.md). Return to the
[harness family index](README.md) for other host-specific setup guides.
