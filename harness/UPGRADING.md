# Upgrading the company harness

## NanoClaw v2026.11.0

This source upgrade advances the recorded core baseline from `acc2b1c8` to
`3307c3e0` (stable v2026.11.0). The installed Codex and OneCLI files are refreshed
from the stable release's skill payloads. Slack is refreshed from `4a036385`,
the channels branch's v2026.11.0 synchronization, including its formatting fixes.
Exact revisions are recorded in `upstream.json`.

The Codex CLI moves from 0.162.1 to 0.169.0. The gateway stays on OneCLI 1.45.0,
with CLI 2.11.0 and SDK 2.2.1. Both agent and coordinator images use Node 22.23.5;
the coordinator's pnpm pin follows the core release at 10.34.9.
Company configuration, workflow playbooks, review repository restrictions, and
host API v1 remain part of this fork.

### Before deploying

Read the [upstream release notes](https://github.com/nanocoai/nanoclaw/releases/tag/v2026.11.0).
This PR upgrades source only; it does not migrate or restart a running install.

1. Record the current deployed commit and image IDs. Back up company YAML,
   `.env`, `data/`, `groups/`, `store/`, and the gateway vault/database using the
   installation's backup procedure. Protect these backups as credentials.
2. Check the actual gateway version, not just this repository's pin. Follow
   [the OneCLI upgrade guide](../docs/onecli-upgrades.md) for older gateways,
   database-password hardening, and grant verification. OneCLI 1.45 is the last
   version that converts the old secret rules; do not skip that migration.
   A source merge does not rotate a deployed database password or change grants.
3. If using webhook delivery across containers or hosts, review `WEBHOOK_HOST`:
   upstream now defaults to loopback. Socket Mode remains the harness default.
4. Review existing Slack bot-to-bot memberships: upstream now identifies sibling
   bots as `slack:bot:U…` rather than `slack:bot:B…`. Reapprove only intended bots.
5. Build both images at the final installation path. Run the local verification
   commands in the README and `pnpm exec tsx scripts/provider-contract-verifier.ts
   --required-declared codex` before switching the service. Drain active jobs
   before replacing source mounted into agent containers.

### Verify the deployment

- An authorized Slack member gets a reply; an unlisted member is denied.
- A thread continues after coordinator restart without losing its context.
- A Codex agent answers through the gateway. For missing workspace/account IDs,
  follow the release's provider reauthentication procedure; retain one intended
  login and explicitly grant its credential to the intended groups.
- A private PR review covers the requested revision and stays within the configured
  repository allowlist. Posting remains an explicit `--post` action.
- Scheduled work remains paused unless deliberately enabled. No paid API fallback
  is introduced to hide exhausted or revoked subscription credentials.
- If configured, a host API v1 worker lease runs an approved recipe and releases
  cleanly. Confirm native artifacts before deleting disposable workers.

Live Slack, subscription refresh, gateway grants, and Tart/Softnet behavior must
be checked on the prepared deployment; local unit suites do not establish them.

### Roll back

Stop and drain the upgraded service, restore the recorded checkout and image IDs,
and restore the pre-upgrade company state if migrations changed it. Restore the
gateway database separately if its rules were migrated. Keep a rotated database
password synchronized with its saved gateway environment; reverting source does
not require reverting password hardening. Verify a real Slack/Codex exchange
before resuming schedules. Do not stamp an installation record to bypass a failed
migration or startup-integrity check.

## CI in this repository

The `CI` workflow validates the installed company stack: full host tests on Node
22/24, runtime tests, typechecks, harness tests and template compilation,
dependency pins, and coordinator/agent image builds with smoke checks. Image
builds run on Linux amd64; the initial upgrade was also built locally on arm64.
Both `ci` and `gate` require successful image builds and never accept skipped
required jobs as success. These checks do not require company credentials.

Upstream-only registry, published-image verification, labeling, and stale-triage
jobs are guarded to `nanocoai/nanoclaw`. Registry tests install every optional
provider/channel and fetch upstream historical commits from `origin`; this
snapshot-based company repository has no registry branches or upstream history.
The publisher verifier expects NanoClaw release tags and its private ECR role.
Those checks remain in source for upstream maintenance; the fork tests its
installed Slack/Codex/OneCLI code through the host/runtime suites and builds its
own images rather than claiming upstream publisher verification.

The inherited `Label PR` workflow used `pull_request_target`. GitHub blocks that
privileged trigger by default on public repositories before evaluating job guards.
This fork changes it to an ordinary `pull_request` event and leaves the label job
guarded to upstream; no Actions security policy is relaxed. The old base-branch
workflow can still produce a startup failure on this PR until the change merges.
That is a repository-policy failure, separate from the passing application checks.
