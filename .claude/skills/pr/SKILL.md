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
- `-b <branch>`: Override the base branch. Without this flag, the repository's default branch (resolved via `gh pr create`) is used. Reach for this only when stacking a PR on top of another feature branch.
- `-i <N[,N,...]>`: Comma-separated issue numbers. Each becomes a `Closes #<n>` line appended to the PR body so the issues auto-close on merge.
  - `/pr -i 2` → `Closes #2`
  - `/pr -i 2,5` → `Closes #2` + `Closes #5`
  - Mixing `Closes` and `Relates to` in one PR is rare and explicitly unsupported here — edit the PR body manually after creation if needed.

## Steps

1. Parse `-d` (alias `--draft`), `-b <branch>`, and `-i <N[,N,...]>` from `$ARGUMENTS`.
2. Sanity-check the current branch:
   - Run `git status` and `git diff` to confirm there are no uncommitted changes the user forgot to commit. If any exist, warn and ask whether to proceed.
   - Confirm the current branch is not the base branch itself (e.g., user is on `main`). If it is, stop and explain.
3. Push if needed:
   - If the branch has no upstream or is ahead of origin, run `git push -u origin <current-branch>`.
4. Guard against duplicate PR:
   - `gh pr list --head <current-branch> --json url --jq '.[0].url'` — if a PR already exists for this branch, print its URL and stop. Do NOT create a new one or edit the existing one; if edits are needed the user should use `gh pr edit` directly.
5. Resolve base branch:
   - If `-b <branch>` was passed, use it.
   - Otherwise let `gh pr create` infer the repo default. For log / diff inspection in the next step, resolve it via `gh repo view --json defaultBranchRef --jq .defaultBranchRef.name`.
6. Collect context for the PR body:
   - `git log <base>..HEAD --oneline` — commit subjects on the branch, used to summarize the change.
   - `git diff <base>...HEAD --stat` — file-level scope.
7. Draft the title and body:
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
8. Confirm with the user:
   - Show the drafted title and body.
   - Wait for approval before creating the PR.
9. Create the PR:
   - `gh pr create` with `--title` and `--body` (use a HEREDOC for the body to preserve formatting and newlines).
   - Pass `--draft` when `-d` / `--draft` is set.
   - Pass `--base <branch>` only when `-b <branch>` is explicitly provided; otherwise omit so `gh` uses the repo default.

   Example invocation:
   ```
   gh pr create --title "the pr title" --body "$(cat <<'EOF'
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
- Never create a second PR for a branch that already has one — surface the existing URL and stop.
- Never include credentials, `.env` contents, or similar secrets in the PR title or body.
- Keep the title under 70 characters; put detail in the body.
- If the user asks to modify an existing PR, direct them to `gh pr edit` instead of re-running this skill.
