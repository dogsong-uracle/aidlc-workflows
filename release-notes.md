Compatibility: refresh plus a step

AI-DLC 2.11.5 adds Uracle Athena Code as a project harness in this fork, including native CLI selection, project-file projection, diagnostics, and release assets.

**Athena Code:** After installing or updating, run `aidlc config --harness athenacode --yes` in each project you want to set up for Athena Code. This projects the project-local files and adds the Athena integration surfaces.

### Athena Code

- `aidlc config --harness athenacode` recognizes the Athena Code harness and projects its `.athena` runtime files into the project.
- Setup includes Athena-specific modes and the `/aidlc` project command; `aidlc doctor` reports the project-file setup.
- The adapter configuration registers SessionStart and Stop. It does not configure PreToolUse or PostToolUse guard mappings.

### Installer and release pipeline

- The fork release includes native CLI and runtime assets for installing and configuring the Athena Code harness. Set `AIDLC_RELEASE_REPOSITORY=dogsong-uracle/aidlc-workflows` when using the fork's installer so downloads and provenance checks use the fork.
- This Preview passed its artifact checksum/provenance checks and candidate install/uninstall lifecycle checks on the tested platforms. Update from the previous custom-version fork release is a separate check and did not pass.

### Release checks

- The Full Suite run was cancelled after its report recorded a failing `t243-install-mechanism` assertion and failures in live-test jobs.
- The native update check rejected `v2.11.4-uracle.athenacode.20261126.1` because its version does not match the installer's accepted version format. The copy check returned HTTP 404 because that release has no `aidlc-copy-runtime` archive.
