---
name: github-change
description: Implement an authorized change in an allowlisted repository and publish a draft PR.
---

Call github_change_prepare with the repository. It clones a complete checkout,
pins the default branch, and returns a workspace ID and path. Read the repo's
instructions, edit the returned path, run suitable checks, and inspect the full
`git diff` plus untracked files. Never write or store authentication material.

Call github_change_publish with the workspace ID, title, PR body, and a truthful
validation summary. It commits the complete tracked/nonignored change, preserves
binary files and file modes, pushes a new grover/ branch, and opens a draft PR.
It refuses workflow edits, common credential paths, submodules and oversized
changes; resolve the problem instead of omitting files. The tool owns commits
and pushes. Do not use git push, gh, direct write APIs, or edit .git or its state
files to bypass it. If publication fails, retry with the same workspace ID; do
not claim completion until the tool returns a verified draft PR URL.

Credential setup is operator-owned. This workflow requires short-lived GitHub
App installation credentials for this repository through the gateway: bearer
injection for api.github.com/repos/OWNER/REPO/_ and Basic injection for
github.com/OWNER/REPO.git/_ (including the smart-HTTP discovery query).
Never ask a Slack user to send tokens. No model or repository credentials belong
in the agent filesystem. Other chat/review groups should retain read-only grants.

These tool checks guide publication; they are not an isolation boundary against
arbitrary shell code. Use a dedicated group, a repository-scoped App, and branch
protection. The App must have Contents and Pull requests write, metadata read,
and optionally Actions/Checks/Statuses read. Do not grant Workflows or Admin.
