---
name: pr
description: Create a pull request from the current branch via the GitHub CLI. Use when the user invokes /pr, asks to open a PR, or wants to raise a pull request from the current branch.
---

Create a pull request from the current branch using `gh pr create`.

## Usage

```
/pr
/pr -d
/pr --draft
/pr -b feature/base
/pr -i 2
/pr -i 2,5
/pr --draft -i 2
/pr -d -b feature/base -i 2,5
```

## Options

- `-d` (alias `--draft`): Open the PR as a Draft (default: Ready for review). Reach for it only when the work really is unfinished — a shape put up for discussion before it is built out; mark it ready later with `gh pr ready`.
- `-b <branch>`: Override the base branch. Without this flag, the repository's default branch is used. Reach for this only when stacking a PR on top of another feature branch.
- `-i <N[,N,...]>`: Comma-separated issue numbers. Each becomes a `Closes #<n>` line appended to the PR body so the issues auto-close on merge.
  - `/pr -i 2` → `Closes #2`
  - `/pr -i 2,5` → `Closes #2` + `Closes #5`
  - Mixing `Closes` and `Relates to` in one PR is rare and explicitly unsupported here — edit the PR body manually after creation if needed.

## Steps

1. Parse `-d` (alias `--draft`), `-b <branch>`, and `-i <N[,N,...]>` from `$ARGUMENTS`.
2. Resolve the base branch once, and use that same value for every later step:
   - If `-b <branch>` was passed, use it.
   - Otherwise use the repository default: `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`.
   - Run `git fetch origin <base>:refs/remotes/origin/<base>` and use `origin/<base>` as the ref in git commands, so a base that exists only on the remote still resolves (the explicit destination also works in `--single-branch` clones).
3. Sanity-check the current branch:
   - Run `git status` and `git diff` to confirm there are no uncommitted changes the user forgot to commit. If any exist, warn and ask whether to proceed.
   - Confirm the current branch is not the base branch itself (e.g., user is on `main`). If it is, stop and explain.
4. Guard against a duplicate PR:
   - `gh pr list --head <current-branch> --state all --json url,state` — this includes closed and merged PRs, not just open ones.
   - If an open PR exists for this branch, print its URL and stop. Do NOT create a new one or edit the existing one; if edits are needed the user should use `gh pr edit` directly.
   - If only closed or merged PRs exist, list their URLs and states, and ask whether to open a new PR anyway (or reopen the closed one with `gh pr reopen`).
5. Collect context for the PR body:
   - `git log origin/<base>..HEAD --oneline` — commit subjects on the branch, used to summarize the change.
   - `git diff origin/<base>...HEAD --stat` — file-level scope.
6. Draft the title and body:
   - **Title**: under 70 characters, English, imperative form that summarizes the **whole branch** (not just the latest commit). Follow the repository's commit-message subject style for tone.
   - **Body**: English throughout. Shape:

     ```
     ## Summary
     - <bullet 1>
     - <bullet 2>

     ## Test plan
     - [ ] <checklist item 1>
     - [ ] <checklist item 2>

     Closes #<n>
     Closes #<m>

     🤖 Generated with [Claude Code](https://claude.com/claude-code)
     ```

     - Summary bullets: 1-3 items, summarizing the intent of the branch (derived from commit subjects + diff).
     - Test plan: checklist of what a reviewer / maintainer should verify. Leave items unchecked; they are for the human to tick off.
     - Drop the `Closes #…` lines entirely if no issue numbers were given.
     - If `-i` was given and the base is not the repository default branch, warn the user: GitHub only honors closing keywords on PRs that target the default branch, so merging this PR will not close those issues and they need to be closed separately.
7. Confirm with the user:
   - Show the drafted title, body, and base branch.
   - Wait for approval before pushing or creating anything.
8. Push if needed (only after approval):
   - If the branch has no upstream or is ahead of origin, run `git push -u origin <current-branch>`.
9. Create the PR:
   - `gh pr create` with `--base <base>` (the value resolved in step 2, always passed so the PR matches the drafted diff), `--title`, and `--body` (use a HEREDOC for the body to preserve formatting and newlines).
   - Pass `--draft` when `-d` / `--draft` is set.

   Example invocation:
   ```
   gh pr create --base main --title "the pr title" --body "$(cat <<'EOF'
   ## Summary
   - ...

   ## Test plan
   - [ ] ...

   Closes #2

   🤖 Generated with [Claude Code](https://claude.com/claude-code)
   EOF
   )"
   ```
10. Print the resulting PR URL.

## Important

- Write the PR title and body entirely in English, even when the conversation is in another language.
- Never force-push or skip git hooks as part of this skill.
- Never create a second PR for a branch that already has an open one — surface the existing URL and stop.
- Never push before the user has approved the drafted PR.
- Never include credentials, `.env` contents, or similar secrets in the PR title or body.
- Keep the title under 70 characters; put detail in the body.
- If the user asks to modify an existing PR, direct them to `gh pr edit` instead of re-running this skill.
