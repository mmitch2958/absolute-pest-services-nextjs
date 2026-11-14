---
name: Shared main branch coordination
description: Collaboration and synchronization expectations for this project's shared GitHub repository.
---

The user has other teams working on APS and wants the repository updated before publishing so shared `main` stays current. The user approved `github.com/SteelCity-ai/APS` as the canonical repository, seeded from this Replit workspace.

The Paperclip team's previous repository is `github.com/SteelCity-ai/AbsolutePestServices.com`. They should port missing features into APS through reviewed pull requests, not replace APS or merge unrelated histories. Keep both previous repositories untouched.

The other teams update code in GitHub only. This Replit project pulls their updates, validates them, and prepares production publishing; they do not run separate production deployments or need separate database connections.

The user approved a fresh initial Git commit for APS instead of importing this workspace's old history.

**Why:** The old shallow history referenced unavailable historical objects that prevented GitHub from accepting a push. Preserve that old history separately; APS should start from the complete current tracked file snapshot.

**Why:** Publishing a workspace that is behind or not pushed can leave production and collaborators on different revisions. Shared-branch updates can also remove reference files that are not imported by application code but remain useful to collaborators.

**How to apply:** Before publishing, fetch the configured GitHub remote, compare the current branch in both directions, inspect unpushed commits and deletions, then push only when the update is a safe fast-forward and no destructive file changes need user approval. Never force-push or overwrite remote commits.
