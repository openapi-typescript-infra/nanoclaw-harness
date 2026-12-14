# GitHub change-to-draft-PR workflow

Enable `implement-change` as a separate workflow with a pattern such as
`^(?:<@[A-Z0-9]+>\s+)?implement(?:\s|$)`, a named model profile, explicit
Slack membership, and a GitHub integration whose resources list exact repositories.
Then run `company:check` and `company:build`. Provision a new group from the
implementation template using the administrative CLI; do not delete an existing
provisioning receipt to rerun all jobs. Add its intended members and wiring.
The conversation playbook leaves implementation commands to that group.

The agent gets a complete Git checkout, reads repository instructions, edits,
runs checks, and calls `github_change_publish`. Publication preserves binary
files, executable bits, symlinks and deletions. It creates a new `grover/UUID`
branch and a **draft** PR; it never force-pushes, deletes a branch, merges or
pushes to the base branch. It refuses workflow/credential paths, submodules,
more than 200 changed files, files over 10 MB, and changes over 50 MB. It fails
rather than publishing a partial change. Ignored build output is not published.
A lost PR-create response can be retried with the same workspace ID.

## Credentials on the trusted host

Use a company-owned GitHub App installed on only the intended repository.
Grant Contents and Pull requests read/write, Metadata read, and optionally
Actions, Checks and Commit statuses read. Do not grant Workflows, Administration,
Secrets or organization permissions. Protect the default branch independently:
workflow instructions and MCP checks are not a security boundary against the
agent's native shell. A repository-scoped token can write elsewhere in that
repository if used outside these tools.

Keep the App private key in an unmounted host directory, mode 0600. Create an
operator configuration there containing `appId`, `installationId`, `repository`
(`owner/name`), `keyFile` (absolute path), and `name` (a unique vault name prefix).
The directory and configuration should be mode 0700/0600. Never store them in
company YAML, generated plugins, group mounts or this repository.

From the installation root, as the trusted deployment user:

```sh
node --import tsx harness/github-app-credentials.mjs /protected/path/config.json
```

The helper signs an App JWT, mints one repository-restricted installation token
for coding and a second read-only token for review, verifies each repository
scope, and saves three named generic OneCLI credentials:

- Code API: Bearer injection on `api.github.com/repos/OWNER/REPO*`.
- Code Git: Basic injection on `github.com/OWNER/REPO.git*`.
- Review API: a separate read-only token on the same API path.

Repository access is also enforced by GitHub on the installation token. Generic
injection avoids the incomplete custom-App operation matching in pinned OneCLI
1.45.0; it does not require changing the gateway version or global policy.
Give only the coding group's gateway agent the two code credential IDs. Give
only intended review groups the review credential. Keep model grants unchanged.
Do not attach these secrets to all Codex groups or reuse an org runner PAT.
The receipt beside the key contains IDs and expiry timestamps, never tokens.

Run the helper through a supervised host timer every ten minutes. Update existing
vault entries in place so grants survive refresh. Alert on timer failure: GitHub
installation tokens expire in one hour, and there is no stored PAT fallback.
Protect the management `.env` and keep it outside all agent mounts as usual.

## Verify and remove

Verify an authorized Slack task can prepare a private checkout and opens a draft
PR as the App identity. Confirm CI is triggered, base branch is unchanged, and
the chat/review groups have no code credential grants. Report checks the agent
could not run. A unit suite does not establish live proxy or token refresh access.
For a smoke task, use a small explicitly requested change; do not invent repository
changes merely to test permissions.

To disable, remove the implementation wiring, stop its sessions, revoke its two
code credential grants, and stop the refresh timer. Remove its group and host
key/config only when their history is no longer needed. Revoke the App's key or
uninstall it in GitHub to revoke repository access. Existing draft PRs and branches
are ordinary GitHub objects and remain for human review or cleanup.
