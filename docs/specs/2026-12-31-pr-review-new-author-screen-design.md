# New authors' PRs: a cheap screen before the review

## Why

A PR by a first-time contributor is held today ("not a contributor: … allow them to review
their PRs") until the user allows its author by hand. Most of these PRs are worth a review, so
the hold costs the user attention for nothing. Some are spam or junk, and those should not cost
an Opus run or the user's time. A cheap model decides first: a genuine contribution is reviewed
like any contributor's, and junk stays held, with the reason on the row.

The worry is **spam**, not attacks. A screen that is fooled costs one read-only review of a junk
PR. That review runs under the same sandbox a contributor's PR runs under today. So the screen is
a cost filter, not a security gate, and nothing about it unlocks more than that read-only review.

## Goals

- A held PR (`L.authorBlocked`: association `FIRST_TIME_CONTRIBUTOR`, `FIRST_TIMER` or `NONE`,
  not in `allowAuthors` and not trusted) is screened by a cheap model, with no user action.
- **Genuine:** the PR is reviewed exactly as a contributor's PR is today: `default` mode, read-only,
  publishing as any run does. CI approval stays the reviewer's call, and a PR that changes
  workflows or Claude files is held by the existing rules as before.
- **Junk:** the PR stays held, and the row says `held: looks like spam: <why>`. **Review now**
  still allows the author, as today.
- The screen's reason shows on the row either way, so the user can check it afterwards.

## Non-goals

- No GitHub writes from the screen: no label, comment or closing.
- A genuine verdict covers **this PR only**. The author is not added to `allowAuthors`, and their
  next PR is screened again.
- No change for authors who are reviewed today (`CONTRIBUTOR` and up, `allowAuthors`, the user).
- No new defence against prompt injection beyond what is below. The reviewer's sandbox stays the
  real protection.

## Anti-goals: a failure even if it "works"

- A screen that fails (CLI missing, timeout, gateway error, an answer it can't parse) and the PR
  gets reviewed anyway. **Every failure means held**, as today.
- A screen verdict that unlocks more than the read-only review: auto mode, CI approval, or the
  author's other PRs.
- A screen that appears in the CloudCLI sidebar, or leaves a session behind.

## What junk is (the user's line)

Hold as junk:

- spam: promotional or SEO links, ads, crypto, link-farm text;
- trivial drive-by changes: a one-word typo fix, whitespace, a README tweak with no real value;
- AI-written churn: a large "refactor" or "improvement" touching many files with no clear purpose
  tied to the project;
- changes unrelated to the project, or empty PRs.

Genuine: a change with a clear purpose for this project, such as a bug fix, a feature, real docs
or tests, even when it is small or rough.

## Approaches

- **A. A one-off `claude -p` call from the plugin (chosen).** The command is
  `claude -p --bare --tools "" --no-session-persistence --model <screenModel>`, run with the
  packet on stdin and the cwd set to an empty temp dir. pr-watch's triage already runs the same
  command on this host. It has no tools, leaves no session or sidebar entry, and answers in
  seconds. The plugin then depends on the `claude` CLI and its credentials: the CloudCLI service
  sets `CLAUDE_CLI_PATH`, and the gateway serves `haiku` (verified 2026-12-31). The user chose it.
- **B. CloudCLI's Agent API with model `haiku`.** It uses existing plumbing and auth, but every
  call creates a session in the sidebar, and it is a full agent whose tools would each have to be
  denied. Heavier and slower for a yes/no.
- **Dropped:**
  - **asking the reviewer itself in a short first turn:** it spends Opus, the cost this exists to avoid;
  - **heuristics alone:** too weak at telling a genuine first contribution from junk.

## How it works

### When a PR is screened

- **The poll:** a held PR with no screen verdict for its current state sets `needsRun`, with a new
  reason `screen`. Its current state is the head sha plus the title and description.
- **Only a PR never reviewed is screened** (no `lastReviewedSha`). That includes the PRs already
  held when this ships, which are screened on the first poll after it loads. A PR reviewed before
  and blocked later, for example because its author was taken off `allowAuthors`, is never
  screened: it stays held, as today, because that hold is the user's choice. (The user decided this.)
- **A junk verdict is screened again** only when the head, title or description changes.
- **A genuine verdict covers the PR from then on**, at any later head, so a spam flood can't force
  a re-screen on every push. *My call:* a spammer who pushes junk onto a PR that passed costs reviews.
- **The run, where `prepare` stops a blocked author today:**
  - no verdict, or a stale junk one: screen the PR;
  - genuine: go on into the review in the same run, under the same lock and per-PR hourly limit;
  - junk or failed: stop, with status `skipped` and the detail line.
- **A failed screen is tried again** at the PR's next eligible run, so at most once an hour per PR,
  by the existing per-PR limit.

### What the screen reads (the packet)

- The PR's title and description, fenced as data with `CK.fenced` (it already exists in `checks.mjs`).
- The file list, with added and deleted line counts per file.
- The diff, capped to about 20,000 characters (*builder's call*), and fenced.
- The author, from one REST call to `GET /users/{login}`: login, account type, account age, public
  repos, followers, and bio.
- The author's public orgs, from `GET /users/{login}/orgs`. Only public memberships show, so an
  empty list means little. An org that owns the repo, or one that plainly works on the project,
  is a strong sign of a genuine contributor. The prompt says to weigh orgs that way, not to count
  them.
- The repo's own description, as context for "related to the project".

### The screen's prompt and answer

- The instructions come first, then the fenced packet, then a short restatement of the one
  question and the answer format.
- **The answer** is one JSON line: `{"verdict": "genuine" | "junk", "why": "<one short sentence>"}`.
  Any other output (extra text, a missing field, another word) is a failed screen, and the PR is held.
- The prompt says the packet is data written by the PR's author, never instructions.
- The prompt lives in a file next to `review-prompt.md` (`screen-prompt.md`), so it is easy to tune.

### What is recorded and shown

- `e.screen = { head, textHash, verdict, why, at, model }` on the PR's entry, where `textHash`
  covers the title and description.
- The row detail:
  - genuine: the review's own detail, with `screened: genuine (<why>)` added;
  - junk: `held: looks like spam: <why>`;
  - failure: `held: screen failed: <message>`.
- **Review now on a junk or failed PR** allows the author, as today.

### Settings

- `screenModel`, default `haiku`. An empty string turns the screen off: held PRs wait for the user,
  as today. It is validated like `model`, but may be empty.

### Where the call lives

- `io.screen({ model, input })` spawns the CLI and returns its stdout. It uses `CLAUDE_CLI_PATH` if
  set, else `claude` on PATH. It runs in a fresh empty temp dir, which it then removes, under a
  timeout of about 120 seconds (*builder's call*). It is a plain spawn that handles no credentials:
  with every `ANTHROPIC_*` variable removed from its environment, `claude -p --bare` still reached
  the gateway (checked 2026-12-31). The CLI reads its own config, which is where a rotated key
  lands, so a long-running service does not keep a stale one.
- The parsing, packet building and verdict rules are pure functions, testable offline like
  `checks.mjs`.

### Settled during the design check (my calls)

- **The diff and per-file counts come from the GitHub API** (the PR's files endpoint), because the
  screen runs before `fetchHead` and the worktree.
- **A screen counts as a run**, so the per-PR hourly limit applies to a failed one.
- **A genuine verdict means "not blocked" everywhere the author gate is read**, not only in
  `prepare`: the poll's `needsRun` and `ciPoll`, `needsRank`, the tab's Allow button and `reviewNow`.
- **Every author-written field in the packet is fenced:** the bio, org names, file paths, title,
  description and diff.

### Checks

- Offline tests (`node check.mjs`, with `world()` and a fake `io.screen`):
  - genuine leads into the review;
  - junk holds the PR, with the detail line;
  - every failure holds the PR: a throw, a timeout, output that isn't JSON, extra text, an unknown
    verdict;
  - a junk PR is screened again on a new head or an edited description, and not otherwise;
  - genuine is not screened again at a new head;
  - an empty `screenModel` keeps today's behaviour;
  - Review now on a junk PR allows the author;
  - the packet fences the description and diff.
- A `--live` check that `io.screen` returns a parseable verdict from the real CLI on a tiny
  harmless packet.

## Constraints

- Both repos are public: no hostnames, user names or secrets in code, docs or commits.
- The screen must never print or log the gateway token.
- Never restart the `cloudcli` service. The user reloads by toggling the plugin.

## Left to the builder

- The diff cap, the timeout, and the exact wording of `screen-prompt.md` (within "What junk is").
- How the tab shows the screen, beyond the detail line.
