// Athena Code onboarding fills. The feature audit is static-only; do not claim
// that hook refusals or native mode permissions have been observed in the IDE.
import type { OnboardingFills } from "../../scripts/onboarding.ts";

const fills: OnboardingFills = {
  invoke: "/aidlc",
  slots: {
    frontmatter: "---\nactivation: always\n---",
    title_block: `# AI-DLC on Athena Code

This project carries AI-DLC's project-local runtime in ".athena/". Start or continue work by invoking "/aidlc" and describing what you want to do. Use "/aidlc --doctor" to inspect the setup. Athena Code 1.0.15's hook and mode behavior has only been checked statically; IDE discovery, enforcement, and command UI loading remain unverified.
`,
    prereq_bullets: `- **Uracle Athena Code 1.0.15**: the installed version used to check the hook payload contract.
- **Bun**: required for the authored hook adapter and the project's AI-DLC CLI scripts.
- **Project setup**: run \`aidlc config --harness athenacode\` to project the runtime into \`.athena/\`.
- **Hooks**: AI-DLC adds its registrations to \`.athena/hooks.json\` while preserving other registrations in that file. Hook mapping is configured for the measured tool calls, but IDE UI discovery and actual guard enforcement remain unverified; do not rely on hooks as a security boundary.`,
    prereq_bullets_tail: "",
    agents_note: `The project-local \`.athenamodes\` source carries the conductor and 14 core persona entries. Custom Mode activation and tool group enforcement require Athena IDE validation.`,
    hook_permissions_note: `The adapter uses fixed argument arrays for child processes and does not accept commands from the payload. This code-level property is not proof that Athena discovers the registry or blocks a tool when the adapter emits a refusal.`,
    structure_extra: "",
    sections_before_resumption: `## What's different on this harness

- Athena Code 1.0.15's observed \`read_file\`, \`write_to_file\`, and \`execute_command\` names map to AI-DLC Read, Write and Bash inputs for PreToolUse. Successful PostToolUse Write calls are mapped to audit and sensor hooks.
- \`UserPromptSubmit\` is inert in the installed version. AI-DLC does not register it or use it for human presence or approval. The payload has no verified session ID, so \`task_id\` is never treated as a session ID.
- The source mapping and hook registry have unit coverage; actual Athena IDE discovery and enforcement are not verified by that coverage. Continue using Athena's normal trust and permission controls.`,
    sections_after_resumption: "",
  },
};

export default fills;
