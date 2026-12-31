# PR Reviews for CloudCLI

A CloudCLI plugin tab that reviews other people's open pull requests on the GitHub repos you watch,
so a pending review is waiting for you in the morning.
It polls GitHub, and for each PR that is new or has changed it makes a worktree at the PR head,
opens a CloudCLI session in it, and has a Claude agent write a draft. The plugin then puts that
draft's comments on GitHub as a **pending** review under your account, and at the end of the run
[publishes it](#publishing) as a comment review, with every AI-written comment marked as such. A
review of your own PR, or one where the agent doubts a comment of yours, is held until you press
**Publish**. Open the session from the tab to talk to the agent, and edit a held draft in GitHub as
you like. Your edits are kept: the plugin tells yours from the agent's and merges on the next run.

It needs CloudCLI, with an API key for its Agent API, and the GitHub CLI `gh`, logged in as the
account the reviews are posted from. It runs on plain CloudCLI; a few
[CloudCLI patches](#cloudcli-patches) from the kit add the rest.

## Install

Either of these:

- In CloudCLI, **Settings > Plugins**, install from git with
  `https://github.com/liran-funaro/cloudcli-pr-review`. CloudCLI clones it into
  `~/.claude-code-ui/plugins/cloudcli-pr-review/`.
- Run the [cloudcli-kit](https://github.com/liran-funaro/cloudcli-kit)'s `install.sh`, which
  clones the same repo into the same folder (or pulls it when it is already there), along with the
  kit's CloudCLI patches.

A change to the plugin's files, an update included, loads when you turn PR Reviews off and on
again in Settings > Plugins. CloudCLI itself needs no restart for it.

## Setup

The plugin's config is `~/.config/cloudcli/pr-review.json`. Nothing creates it but you: with no
config file, the tab shows a setup view in place of the list. It holds:

- **GitHub:** the account `gh` is logged in as, which is the one reviews are posted from, or the
  error and `gh auth login` to run in a terminal before you reopen the tab.
- **CloudCLI:** its address (`http://127.0.0.1:3001` by default) and an API key. Create the key in
  CloudCLI's **Settings > API & Tokens**.
- **Repos:** one row per repo to watch, as `owner/repo`, and the folder of your clone of it on this
  machine. Reviews get their worktrees beside that clone. **Add repo** adds a row. The server
  checks that the folder exists and that its `origin` remote is that repo.
- **You:** your name, as the posted text says it (`posted automatically from Pat's account`). It
  starts as your GitHub profile name. Empty, the plugin uses that profile name, or your login when
  the profile has none.
- **CloudCLI patches:** the [patches](#cloudcli-patches) the plugin uses, each `checked on first
  use` until the plugin has used it.

**Save** checks every value first (one bad value saves nothing, and the view names it), then writes
the file with mode 600, since it holds the key, and the rest of the keys take their defaults. It
never writes over a config file that already exists. The next poll looks at your repos, or press
**Refresh**. Everything else is in the tab's **Settings** (see [Configuration](#configuration)).

## What a review holds

Every finding is a review comment, so nothing meaningful lives only in a summary: on its line, or,
for a general point, a file-level comment at the top of the most relevant file. A comment on a line
that isn't in the diff becomes a file-level comment on that file, starting `(line N)`. One on a file
outside the PR is refused, and the agent's one retry is told to move it to the most relevant file
in the diff.

The comments follow the plugin's own format, whatever a repo's review skills add to it: an
assessment (✅, ⚠️ or ❌, then **Why:**, then, where useful, **Recommendation:**), a **Major** 🔴,
**Minor** 🟡 or **Nit** 🔵 label on every finding, a `suggestion` block for a concrete Minor or Nit
fix, `<details>` for a long explanation, and "we" language with file and line references. A
comment that comes from a convention a skill names says so, for example "(development: Linear Code
Flow)".

The agent writes two summaries. The **brief** is for you alone, and never goes to GitHub. It has
`### What it does` (what the PR changes and why), `### How it is built` (how it is put together and
where to start reading), `### Look closely at` (what to look at closely when you review it
yourself), `### What I checked` (what it checked, against the review skills if any, with the
commands it ran and their results, or that the run was read-only), and `### Your comments` when it
doubts one of your pending comments. The **PR summary** is for the author: short, and only what
they can act on (what to change, or a decision to make), and only what is new since the last
published review. It is empty when it would change nothing the author does, which is often. GitHub
won't set the body of a pending review that has none, and drops an API-set body on submit
(community discussions #188646, #213043, #213044), so the plugin never writes the draft's body: the
PR summary becomes the review's body when it is published, passed to the submit itself. Both
summaries are kept in the plugin's record (`brief.md` and `summary.md`).

The chevron left of a PR's row opens them, one PR at a time. A pending-review row's detail always
says why it is not published: `held: …`, `publish failed: …`, `not published: press Publish`
(something waits in the draft), `a draft of
yours is open on GitHub`, or `nothing published yet: no review of yours on GitHub`. A run that
leaves nothing to publish keeps a published PR published. The panel holds "Doubts on your
comments" when the agent doubts any of yours (see [Publishing](#publishing)), as `path:line: why`,
then "In your pending review" while a draft waits to be published (each comment's `path:line`,
whose it is and its first line), then "For you", then "For the PR" with a **Copy** button, or "No
PR summary needed: the comments say it all".

## The tab

The tab is a compact list in GitHub's dark colours, one line per PR: a state icon (open, draft,
merged, closed), the title, its number and author, pills for the priority, `Approved`, the merge
state, the mode, `imported` and the run status. A blue dot before the title marks a PR the tab's
badge counts: open, not a draft, and either at `pending-review` (a held review, a failed publish,
or a draft of yours) or `agent-approved`.

That green `agent-approved` pill means the agent would approve the PR as it stands (its block's
`agentApproved`, judged on every run). A block that approves while the draft still holds a Minor,
Major or Critical finding, the agent's or yours, or while one already published is open, on
current code, and unanswered by anyone else, is sent back. It never approves on GitHub, and neither
does the plugin, so the PR waits for your own review and approval. It holds for the commit the
agent judged, goes when new commits wait for a run, and clears once you approve that commit. On
your own PR it doesn't count as needing you.

The row's actions (Open session, the log, Apply from session, Publish, Review now, and the fix
loop's) are in its **⋯** menu on the right, so they take no width; a click outside it or Esc closes
it.

The merge state is GitHub's: `needs rebase` (conflicts with the base), `behind base`, `checks
failing`, `checks running`, `checks need approval` (a new author's runs, held by GitHub) or
`blocked`, and nothing when the PR is clean. GitHub works it out lazily, so a new or
just-pushed PR shows its state from the next poll. A PR is approved when GitHub's review decision
says so, or, on a repo whose rules require no review (where that decision is always empty), when a
reviewer's latest review approves and none asks for changes (one read-only GraphQL query per repo
per poll). The same query tells a reviewed PR's `pending-review` (a draft of yours with something
in it is open, or you never submitted a review) from `published-review` (no draft is open and you
have submitted one). A run that adds comments opens a draft, so it is pending again until that
draft is published. A re-run that changes only the summaries stays published.

Each repo lists waiting PRs first, then pending-review, published-review, approved, and drafts
last. Approval and publishing only change the display: new commits or discussion still get
reviewed. Below the repos, a "Not watched" section holds the PRs of repos you
[stopped watching](#repos-you-stop-watching), and a "Merged and closed" section the PRs that
[ended](#merged-and-closed-prs).

### Priority

Inside each of those groups, the most important PR comes first. The agent ranks every PR it
reviews by how important its change is, never by the state of the review: `P0` (critical: it fixes
a security hole, data loss or an outage, unbreaks `main` or a release, or unblocks waiting work),
`P1` (a core feature or fix on the critical path, or a change much else depends on), `P2` (an
ordinary feature, fix or improvement) or `P3` (docs, tests only, tooling, cosmetics, or a refactor
that changes no behaviour), with a one-sentence reason saying what the PR does that makes it that
important. It judges again when the PR's scope changes. A priority given on an older scale is asked
for again by a [rank turn](#rank-turns).

The priority pill comes right after the title (P0 red and P1 orange filled, P2 yellow, P3 muted),
and hovering it shows the reason (it is the pill's accessible label too, as `P1: <reason>`). An open
PR not ranked yet shows a dashed `P?`, whose tooltip says whether the agent ranks it shortly or on
its next review, and goes last in its group. Ties go newest PR first, as GitHub lists them. A merged
or closed PR keeps its last priority, but that section stays ordered by when it ended.

### Effort

Next to the priority, an effort pill says how much focus a review of the PR takes, so you can pick
one to fit your energy: `easy` (green: docs, config, a mechanical change, or a small contained fix),
`medium` (ordinary focus: logic across a few files, or one new idea) or `hard` (purple: concurrency,
security, a protocol or storage format, subtle invariants, or a design to judge). The agent judges
it from how hard the change is to understand and verify, not its size alone, and its one-sentence
reason is the tooltip. A review block without it is still valid; the rank turn asks for it, as it
does for a missing priority, so a PR reviewed before the effort existed gets one. It doesn't change
the order. An open PR with no effort yet shows no pill.

### PRs built on other PRs

A PR built on another open PR (it carries that PR's commits, because it was branched off it rather
than off its base) is not ready for your review: a grey `depends on #N` pill, linked to that PR,
says so. Such a PR sorts with the drafts, and the badge doesn't count it. The agent still reviews
it, but only its own commits (the plugin gives it `own.patch`, the diff after the last commit it
carries), and the review body says the changes from #N are reviewed there. The poll reads each open
PR's commits (one more field in the query it already makes) and finds the dependency itself, even
on a PR of yours. Of two PRs that share commits, the one that has all of them, or else the older,
is the one depended on. When #N is squash-merged the pill turns to `rebase after #N` until the PR
no longer carries those commits; a rebase, or a merge that puts them on the base, makes it ready.

### Rank turns

A PR reviewed before the priority, the effort or the labels existed would wait for new commits or
discussion to get them, so the plugin asks for them in a **rank turn**: one short message to the
PR's existing session, which gives the scales from the review prompt and the repo's labels, and
asks for just the `priority`, `effort` and `labels`, each with its reason, judged from the review it
already did. It costs one short turn per such PR, once. A rank turn goes only to a reviewed PR with
a session CloudCLI still has and no review due. It runs in the PR's own mode, through the same
one-at-a-time queue, only when no review is ready to run, and the per-PR interval doesn't apply to
it. The row shows `running` with `ranking` under it. It prepares nothing, writes nothing to GitHub
and skips the skill check: only the priority, effort and labels land on the PR's entry, and a later
poll [adds the labels](#publishing) to a published PR. A bad reply is asked once more. A busy
session (409) is asked on the next poll, and any other failure waits an hour (`rankFailedAt`).

A fresh review answer without a valid priority, or without a brief, counts as bad output, so the
agent is asked once more. A block from before the priority or the brief existed (a saved answer, or
one that **Apply from session** finds) still applies, and the PR keeps the priority and the brief it
had. A session briefed with an older prompt gets the new one in full on its next run, and is told
that a point an earlier run put only in its summary becomes a comment now.

## Running a review

The tab re-reads the plugin's status every 30 s. **Refresh** polls GitHub now (a poll already in
progress isn't started twice; the button says `polling…`). Each row's **Review now** queues that PR
to run next, past the per-PR interval once, and asks the agent even when nothing changed; it is off
for rows that are running, merged or closed, and the row says `queued` until its run starts. It
also re-runs a PR held by a partial write. A skipped row has **Review anyway** instead (see
[Safety](#safety)). A row with an open draft has **Publish** (see [Publishing](#publishing)). The
buttons refuse while a [`--once`](#reviewing-one-pr-from-a-terminal) is reviewing.

When you keep talking to the agent in the PR's session and it ends a reply with a new review block,
the row's **Apply from session** writes that block (the newest one in the transcript) to the
pending review and says what it applied, or why not, in the row. It never calls the agent. It goes
through a run's own steps: a fresh read of the PR and the draft, the Claude-files rule (see
[Safety](#safety)), the same checks against the draft, the secret scan, a backup and the change log.
It writes nothing when the block is the one last applied, fails a check, or edits or removes a
comment that changed since the agent's last view of the draft (comments carry no edit time, so it
compares their text). Then it publishes as a run does, held by the same rules. The agent names each
comment with a hidden key, so a block that repeats a comment after a publish edits it in place, or
leaves it alone if unchanged, instead of posting it again. It is off while the row is running, queued,
merged, closed or skipped.

The agent is asked only when something changed. Its last valid answer is kept in the PR's record
(`answer.json`) until some of it lands on GitHub. So when a run fails after the agent answered (a
failed write, or a draft you edited during the run), the next run applies that answer without
asking, as long as the PR head and its discussion are as the agent saw them and the answer still
validates against the draft as it is then (none of the comments it edits or removes has changed
since). Otherwise the agent is asked, and told the real reasons. An answer that held a secret is
never applied: the agent is asked again, told which key. When the plugin restarts during a run (it
does when you toggle it in Settings > Plugins), the Agent API run goes on inside CloudCLI. The next
run looks for its answer in the session's transcript (read-only) before asking, and while that
session is still busy its 409 keeps the PR waiting for a later poll.

## Merged and closed PRs

A PR that leaves the open list is looked up once (read-only) and shows as `merged` or `closed`.
Either way the plugin puts it away, once, in order, through the Agent API routes that
[patch 29](#cloudcli-patches) adds:

1. Its sessions, the one it opened and an earlier one it imported (one you started by hand
   included), move to the repo's clone, as CloudCLI's folder chip would move them.
2. Its worktree `<clone>.pr-review.<N>` is removed, with the refs it was checked out from
   (`refs/pr-review/<N>` and `<N>-base`). A worktree with uncommitted work (a change to a tracked
   file, or an untracked file that isn't the plugin's own `.pr-review/` or
   `.claude/settings.local.json`) is kept, and the row says `worktree kept: uncommitted changes`.
   No other worktree is ever touched.
3. The sessions are archived.

Each step is recorded, so one that fails is retried on a later poll from where it stopped. A PR
that reopens gets it all back in reverse: the worktree is recreated, each session moves back to
where it was and is restored, and the PR doesn't run until that is done. `pruneDays` (7) after the
plugin first saw it end, a PR that is still merged or closed is forgotten: its sessions are removed
as the sidebar's Delete removes them (transcripts included), its worktree goes unless it holds
uncommitted work, and its refs, its record in `~/.local/share/cloudcli-pr-review/prs/` and its state
entry are deleted. Seen again after that, it is a new PR. The tab lists merged and closed PRs from
every repo in one section at the bottom, newest end first, each with its repo and when it will be
removed. Without patch 29 the tab says the patch is missing, finished PRs keep their sessions and
worktrees, and each later poll tries again.

## Review skills

`skills` in the config maps a repo, or `default`, to a list of skill names, for example
`{"default": [], "acme/app": ["pr-review", "development", "tests", "ponytail:ponytail-review"]}`.
A repo with no list of its own uses `default`. The prompt names exactly those skills, and asks the
agent to invoke each one with the Skill tool before it reads the diff, and again on an update if
it is no longer in its context. A few known names get a role line of their own: a repo's
`pr-review` skill is used for its method and checklists, with its posting steps skipped and its
local review document written to the run's context dir as `PR_<N>_REVIEW.md`; `development` and
`tests` judge the PR against how the repo builds and tests; `ponytail:ponytail-review` is an
over-engineering pass. Any other skill is invoked and applied as it says. The findings from all of
them are comments. With no skills for a repo, the agent reviews on general judgment, in the
plugin's comment format, and there is no skill check. A config with the older `requiredSkills` key
reads it as `skills.default`.

After a valid answer, the plugin reads the session's transcript for the Skill calls since its last
compaction (a skill Claude Code carries over a compaction whole counts too). If one of the repo's
skills is missing, it sends one follow-up in the same session asking the agent to invoke it and
revise the block. Still missing after that, the review is written anyway and the row says `skills
not used: …`; with no transcript to read it says `skill check skipped: no transcript`. A repo skill
is checked only where the session's folder has it; a plugin skill (`plugin:name`) always is. When
the worktree lacks a repo skill on the list, the agent is told to skip it and review against what
the repo itself sets out (its README, contributing guide and templates), and to review a design
document as one. A saved answer applied without asking the agent is not checked.

### Which copy of the skills

The review skills are every skill in the repo's `.claude/skills` (the listed ones and those they
call), and a run uses the copy you choose, not the PR's. A PR branched before the skills changed
would otherwise be reviewed with its own old copy, even after the update merged. `skillsFrom` picks
the copy per repo: `"base"` (the default, the base branch as it is now) or an open PR's number, such
as a PR that updates them (`{"acme/app": 997}`). Once that PR is no longer open, the base branch is
used. For each run the plugin puts that copy in place of the PR's in its worktree (`git checkout
<ref> -- .claude/skills/<name>`), and puts the PR's own back when the run ends, so the worktree is
clean between runs. `pr.md` tells the agent that `git status` shows them as changed and that they
aren't part of the PR. A skill the chosen copy lacks stays as the PR has it, and a PR that changes
such a skill is still held for **Review anyway**. Since the PR's copy of the other skills never
loads, a PR that changes only them is not held. When a run's skills differ from those of the PR's
last review, the run's message says so and asks for the whole PR to be reviewed again with them.
**Review now** on a PR re-runs it that way.

## Context repos

A review can read other repos besides the PR's. `context` maps a reviewed repo to a list of
`owner/repo` or `owner/repo@branch` entries, for example
`{"acme/app": ["acme/lib", "acme/docs@release-2"]}`. An entry with no branch is read at the repo's
default branch. A repo with no entry gets no context repos. They are the plugin's own shallow copies
in `~/.cache/cloudcli-pr-review/repos/<owner>/<repo>`, never your checkouts, refreshed at the
branch's tip before every run and put back exactly, so nothing a run changed in one outlives it.
The run's `settings.local.json` opens them as `additionalDirectories` and denies `Edit` and `Write`
there, and the agent is given each one with its branch and commit. A copy that can't be refreshed is
left out of that run, which goes on without it, and the run's details say so.

## Repos you stop watching

Removing a repo from `repos`, in Settings or in the file, never deletes its PRs. They move to a "Not
watched" section of the tab and wait there as they are: no runs, no rank turns, no prune, no badge
count, and a fixer's hand-off for one of them stays in the inbox, not taken. The tab's actions on
them are refused (`<repo> is not watched: add it back in Settings`). Add the repo back and its PRs
pick up where they left off. A repo's clone folder can't be changed while the plugin has worktrees
of it.

## Safety

The PR is untrusted input, so:

- **An author who isn't a contributor yet is screened first.** A PR whose author is
  `FIRST_TIME_CONTRIBUTOR`, `FIRST_TIMER` or `NONE` (no commit in the repo) and not in
  `allowAuthors` gets no review until a cheap model (`screenModel`, Haiku by default) screens it.
  The screen is a one-off `claude -p` call with no tools and no session. It reads the PR's title,
  description, files and diff (cut at 20,000 characters), the repo's description, and the author's
  account and public orgs, all as data. **Genuine:** this PR is reviewed read-only, as a
  contributor's is, and the row's detail says `screened: genuine (…)`. The author is not allowed
  for their other PRs, which are each screened. **Junk** (spam, a trivial drive-by, purposeless
  AI-written churn): the PR stays held, and its row says `held: looks like spam: …`. It is screened
  again only when its head, title or description changes. **Any failure** (no CLI, a timeout, an
  answer that isn't exactly one verdict line) holds it as `held: screen failed: …`, with the
  CLI's own words or what came back. The same failure on the same PR is retried after 1, 2, 4
  hours and so on, at most a day apart; a new head or edited text retries at once. A screened PR's
  row has a `screened` pill whose tooltip gives the reason. A PR reviewed before its author was
  blocked is never screened. The PRs already held when the screen first loads are each screened
  on the first poll, one after another, behind the reviews already queued. `screenModel: ""` turns
  the screen off, and such PRs wait for you, as before: no run, no rank turn. A held row says why
  and has **Allow <author>**. After a confirmation, that adds the author to `allowAuthors` in the
  config and queues the PR, and their other PRs are queued too. An allowed author's PRs run
  read-only like any untrusted one, and their reviews publish when they end, as others do. A PR
  reviewed before its author was blocked keeps its review, but its new commits start nothing. Your
  own PRs never wait, and **Settings > Lists** edits the allowed authors. PRs by bots and by
  `ignoreAuthors` are not reviewed at all.
- **CI for a new author is the reviewer's call.** GitHub holds the workflow runs of a new
  author's PR for a maintainer's approval, and the row says `checks need approval`, not that
  they failed. Allowing the author runs only the reviewer. Each review that finds runs waiting at
  the PR's head asks the agent whether the PR's code may run on CI (`ciApproved`, with
  `ciWhy`), and the plugin approves the runs when it says yes; the row's detail says which. A
  PR that changes `.github/workflows/` or `.github/actions/` is never approved by the plugin:
  approve its runs on GitHub yourself.
- **Failed checks are the reviewer's to judge.** When a GitHub Actions job fails at the PR's
  head, the next review gets its log (as data) and the repo's flaky-test issues, and judges each
  failing test: `real` (a review comment on the line at fault, and no re-run), `flaky-test`,
  `flaky-env` (the runner, network or an outside service) or `test-bug` (broken on the base).
  The plugin re-runs a flaky test or a test bug up to twice at a head, and a flaky environment
  with a backoff (5, 15, 45, then every 180 minutes). When a re-run passes, the plugin files the
  occurrence: it opens a marked issue, or counts it on the existing one (reopening it if closed),
  in a visible counter it alone rewrites. A test bug whose re-runs both fail is filed as a test
  bug; one whose re-run passes is flaky. The row's detail says what it re-ran and filed.
- **Auto mode only for trusted authors.** A PR whose `author_association` is in
  `trustedAssociations` runs in `auto` (it can build and test); any other runs in `default`, where
  only reads and your own allow rules run. The worktree's `.claude/settings.local.json` then also
  denies `Bash`, `WebFetch`, `WebSearch`, `Edit`, `Write` and `NotebookEdit`, so they fail at once
  instead of waiting on an approval nobody gives. If you continue a read-only session yourself,
  `Bash` stays denied in that worktree until you edit its `.claude/settings.local.json`. Auto mode
  through the Agent API needs [patch 28](#cloudcli-patches).
- **A PR that touches `.claude` or `.mcp.json` is skipped**, whoever wrote it, because its hooks
  would run in the session. The check reads the commit checked out in the worktree, before the
  plugin writes anything there. The row's **Review anyway** overrules it after a confirmation that
  names the files: the PR is reviewed with its own Claude files, as they are. Later commits run
  without asking while every Claude file the PR touches stays as you allowed it (the plugin keeps
  each file's git object id). A push that edits one of them, or touches a new one, is skipped
  again, naming only those. A worktree held behind by uncommitted changes is always skipped.
- **The plugin is the only writer to GitHub, and only to its own pending review and the PR's
  labels.** The agent produces text; it is told never to touch GitHub, and the worktree denies it
  `gh` (a repo's own `pr-review` skill may end by posting with `gh`). The plugin writes the draft's
  comments, then submits that review as a `COMMENT`, with the agent's text marked (see
  [Publishing](#publishing)). On a PR's first published review it adds labels: the priority one,
  unless the PR has one, and those the agent picked from the repo's own. It never approves,
  requests changes or posts anything else.
- **A secret scan before every write.** The API key and the `gh` token must not appear in the
  draft or either summary, nor in the review body and comments a publish posts, nor must the `env`
  values in `~/.claude/settings.json` and the values in `secretFiles` (`KEY=VALUE` files) whose key
  name contains `TOKEN`, `KEY`, `SECRET`, `PASS`, `CRED`, `AUTH`, `URL` or `HOST` (8 characters or
  more). A hit fails the run as `secret in review (value of <KEY>)`.
- **The plugin's record of the draft is outside the agent's reach**, in
  `~/.local/share/cloudcli-pr-review/`, and the worktree denies the agent that directory along with
  `~/.ssh`, `~/.config`, `~/.claude`, `~/.claude-code-ui` and `~/.cloudcli`. An imported session has
  no such deny file, so there the scan is the backstop.

## Reviewing one PR from a terminal

To review one PR now, run

```sh
node ~/.claude-code-ui/plugins/cloudcli-pr-review/server.mjs --once acme/app#42
```

It needs the config, ignores the per-PR interval, still obeys the Claude-files rule, and publishes
as a run does. Only one process reviews at a time: `--once` refuses while the plugin's poller runs
(turn PR Reviews off in Settings > Plugins first), and the poller skips its polls while a `--once`
runs.

## The fix loop on your own PRs

On your own PR, the row's ⋯ menu has **Assign fixer…**. It lists your sessions, with sessions in the
PR's clone first; pick the one that works on the PR, usually the one that opened it. From then on,
each review of that PR is followed by a request into the fixer's session, sent in `auto` mode and
never waited on (so the loop needs [patch 28](#cloudcli-patches)). The reviewer and the fixer talk
through the plugin, not through your draft: while a fixer is assigned, the reviewer's comments live
in the plugin's `loop-draft.json`, and only its edits to your own pending comments reach GitHub.
Assigning a fixer moves the reviewer's comments already in your draft into the loop. The request
lists the reviewer's comments and your own pending comments. The fixer:

1. makes the simple fixes, then commits and pushes;
2. hands off with `node ~/.claude-code-ui/plugins/cloudcli-pr-review/handoff.mjs <owner/repo#N>
   <file>` (the request gives the exact command). The file sorts each comment as `fixed`,
   `disputed` (with the reason) or `waiting` (with the question for you);
3. then asks you its questions in plain text and ends its turn.

**External reviewers.** A comment on your PR from anyone else (a review thread, an issue comment or
a review) starts the review at once, past the hourly limit. The reviewer gives its take on each one
that still needs a response: a change is needed, or none is, with its case. The fixer gets the
external reviewer's own words with that take beside them, and decides: it fixes the point or
answers it without a change, writing the reply for the external reviewer in its hand-off, or leaves
it waiting for you. The reviewer then judges the fix and the reply, and may send it back. A pending
reply of your own on an external thread is your answer, and the loop leaves that comment to you.

**When the loop rests** (`fix loop done`, `waiting for you`, paused, or a fixer error), the plugin
writes your draft once, for you to review: the reviewer's comments still standing, with the fixer's
question under each one waiting for you, and the fixer's replies, as pending replies on the
external threads. A reply is marked AI-generated unless the fixer says you gave it the words. An
external comment that waits for you gets no reply. A reply to an issue comment or a review goes in
the summary, for the review body. Nothing reaches an external reviewer until you publish. The row
says how many replies are in your draft, and **Publish replies** in its menu sends them: it takes
the waiting comments out of the draft, submits the draft (your own comments in it go out too), and
writes the waiting comments back. The next loop takes the plugin's comments back out of your
draft; what you edited there stays yours.

The hand-off command checks the file at once, adds the commit checked out where it runs, and drops
the hand-off into `~/.local/share/cloudcli-pr-review/inbox/`. The plugin watches that folder. A
hand-off starts the PR's next review at once, past the hourly limit; that review gets `handoff.md`,
removes the comments that are resolved, and leaves the waiting ones. After you answer the fixer, it
hands off again and the loop picks up.

While a request is out, a push or new discussion starts no review of that PR: the hand-off does.
The loop stops when nothing actionable is left: `fix loop done`, or `waiting for you: N comments
need your call`. Waiting for you counts in the badge; a loop that is fixing never does. `fix loop
done` counts only once GitHub says the PR is approved (yours to merge) or while the fixer's replies
sit unsent in your draft: otherwise it waits for the external reviewer, not you. A loop that stopped
starts its round count again when a later review leaves new comments.

While the review runs, a hand-off already in the inbox holds back that review's request: the fixer
has answered, so its hand-off queues the next review, and the request follows that.

- **Pause.** Five rounds without a step from you pause it (`fix loop paused after 5 rounds`), with
  **Continue fix loop** in the menu. A hand-off that resolves a comment that was waiting for you
  starts the count again.
- **Disputes.** A comment disputed twice and kept by the reviewer becomes yours to decide.
- **Push not on GitHub.** A hand-off at a commit GitHub doesn't have yet shows `not pushed: <sha>`
  until the push lands.
- **Faults.** A busy fixer session (409) gets the request again on a later poll, and a gone one
  stops the loop with `fixer session not found`. A fixer turn that ends (or that you stop) with no
  hand-off stops it with `the fixer ended its turn without a hand-off`, so the PR's reviews go on;
  a hand-off the fixer sends later picks the loop up again. A bad hand-off file goes to
  `inbox/rejected/` with its error.
- **What never runs the command.** Review sessions are denied running `handoff.mjs`.

**Unassign fixer** stops the loop, writing what it holds to your draft first.

## Publishing

Your own PRs are reviewed too, as a trusted author's, but their review is only for you: it is
always held (`held: your own PR, press Publish`), so nothing goes out under your name on your own PR
unless you press Publish, and an agent-approved one does not count as needing you.

The review goes out under your account, so everything the agent wrote is marked as AI-written. The
examples below use the name Pat (your config's `name`, else your GitHub profile name, else your
login):

- each comment or reply the agent wrote starts with the line `<sub>🤖 AI-generated</sub>`, and one
  of the agent's that you edited with `<sub>🤖 AI-generated, edited by Pat</sub>`, so the author
  sees it before the text. Your own comments get no mark; context the agent adds under one of yours
  goes under its own `<sub>🤖 AI-added context:</sub>` line. The agent never writes the mark: the
  plugin adds it as it writes the draft, so a draft you submit on GitHub yourself is marked too.
  Take a mark off in the draft and it stays off; keep it on a comment you edit and Publish turns it
  into the "edited by" one. It is never added twice, a mark at the foot (from an older version)
  moves up, and a mark posted under an earlier name still counts as the plugin's;
- a PR summary goes out as the review body, under the line `🤖 This review was written by an AI
  agent (Claude) and posted automatically from Pat's account. Comments marked 🤖 are
  AI-generated.`, followed by any body you started by hand. With no PR summary there is no body
  (your own, if you started one), so a review that only replies to threads posts no empty comment:
  the marked comments and replies say it all. Should GitHub refuse a comment review without a body,
  it is sent again with that line.

At the end of a run that wrote the draft, the plugin submits it as a `COMMENT` review, never an
approval or a change request. A run whose draft has no comments and no PR summary publishes
nothing. A **read-only** run (an author outside `trustedAssociations`) publishes as a trusted one
does: the author gate decides who is reviewed at all, and a read-only run has no tools to reach a
secret with. With `autoPublish` set to `false`, every review is held (`held: autoPublish is off,
press Publish`). A draft you started yourself is published only when its next run writes it, or
when you press **Publish**: loading the plugin publishes nothing. **Publish** asks first, naming the
PR ("Publish this review to GitHub from your account, with the bot marks?"), and goes through the
same step as a run, without the agent. It is off while the row runs or is queued, and refused for a
merged, closed or skipped PR.

Your own draft comments sit in the same pending review, so they would go out with it. So every run
(new commits, new discussion, or **Review now**; your draft never starts one) also audits each of
your pending comments, in the block's `audit`: **agree** (right and worth posting) or **doubt**
(wrong, unclear, unverified or contradicted by the code, with a short `why`). An agree may carry
`context` for the author (evidence, a `file:line`, a failing scenario), which the plugin appends
under your text as `<sub>🤖 AI-added context:</sub>` and the context, leaving your words as you
wrote them. Each run replaces it, an agree without one removes it, it is logged in
`your-comments.log.md` as "AI-added context", and the agent is shown your comments without it. A
run publishes only when every comment of yours in the draft, as it stands at the publish, has an
agree from the latest block; otherwise it is held, on a trusted PR too: `held: the agent doubts N
of your comments`, or `held: N of your comments were not audited` (one you added since, one the
agent edited, or a block from before the audit). A held draft is `pending-review`, so the dot and
the badge count it, and the doubts show in the row's summary and the brief. **Publish** ignores the
audit: you decide. A fresh block needs one verdict for each of your comments it neither edits nor
removes, or the agent is asked again. Every change the agent makes to one of your comments is
logged in `your-comments.log.md`, with its reason and the text before and after; the row's log
opens it.

The secret scan runs again over the review body and every comment as they stand just before the
publish, since your edits since the run are published too. A failed publish loses nothing: the
draft stays pending as it was, the row says `publish failed: …` with the reason, and **Publish** or
the next run tries again (a mark that landed before the failure is not added again). Once
published, the draft is gone from GitHub, so the plugin drops the PR's `posted.json` (the draft as
it last left it), or the next run would take the agent's published comments for comments you
deleted. It also clears `summary.md`, so a later block without a PR summary can't post it twice,
and records `publishedAt` and the review's id on the PR's entry. The row shows `published-review`
at once, as the next poll does. The next run starts a fresh draft: the prompt tells the agent that
earlier reviews may be published, that their comments are now in the discussion under your account
with the 🤖 mark, not to repeat them, and that the PR summary covers only what is new since the last
published review.

The first published review also labels the PR. Its priority label is `P0` (red), `P1` (orange),
`P2` (yellow) or `P3` (grey), the tab's pill colours, each with the scale's meaning as its
description; the plugin creates a missing one in the repo. The other labels are the agent's pick
from the repo's own (it gets them, with their descriptions, as `labels.md`, without `skipLabels`):
the PR's kind and the components it touches. A name the repo lacks is dropped; the plugin never
creates one. A PR that already has a priority label keeps it, so yours or anyone's choice stands,
no label is ever removed, and the plugin never labels a PR again after that. A failed label leaves
the review published (the detail says `label failed: …`), and every poll tries again, its error in
the tab's banner. Each poll also labels any open PR with a published review, yours or the
plugin's, that has none from the plugin yet. A PR reviewed before labels existed gets them from a
[rank turn](#rank-turns).

## Configuration

The config is `~/.config/cloudcli/pr-review.json`, mode 600, read again on every poll. The setup
view writes it the first time (see [Setup](#setup)); nothing else ever creates it. After that, the
tab's **Settings** opens a panel in place of the list that edits every key below but `promptFile`:
you and CloudCLI (name, address, API key, model), the repos, each with its clone folder, its own
skills and its context repos (**Add repo**, and **Remove** on a row), where each repo's review
skills come from and the default skills, publishing, the schedule (including `pruneDays`), the
trusted associations, and the lists (allowed authors, ignored authors, skipped labels, secret
files). **Save** checks every value first (one bad value saves nothing and is named in the panel),
writes them into the file, still mode 600, without touching its other keys, and uses them at once.
The API key is write-only: the panel says only whether it is set, a key typed in replaces it, and
an empty field keeps the stored one. A refresh doesn't redraw over the open panel. The plugin also
writes the file itself when **Allow <author>** adds to `allowAuthors`.

| Key | Default |
|---|---|
| `repos` | `{}`: `owner/repo` mapped to your clone of it, for example `{"acme/app": "~/src/app"}`. The clone must exist and its `origin` must be that repo. Its folder can't change while the plugin has worktrees of it. Removing a repo [freezes its PRs](#repos-you-stop-watching) |
| `apiKey` | `""`: a CloudCLI API key, from Settings > API & Tokens |
| `cloudcliUrl` | `http://127.0.0.1:3001` |
| `name` | `""`: your name as the posted text says it (up to 100 characters, no `<` or line break). Empty: your GitHub profile name, else your login |
| `pollMinutes`, `perPrMinMinutes` | `10`, `60`: the poll interval, and the least time between runs of one PR |
| `pruneDays` | `7`: how long a merged or closed PR stays before its sessions, worktree and record are removed |
| `model` | `opus` |
| `screenModel` | `haiku`: the model that screens a first-time author's PR before a review. `""`: no screen, and their PRs wait for you |
| `trustedAssociations` | `["OWNER", "MEMBER", "COLLABORATOR"]`: whose PRs run in auto mode. Each is one of `OWNER`, `MEMBER`, `COLLABORATOR`, `CONTRIBUTOR`, `FIRST_TIME_CONTRIBUTOR`, `FIRST_TIMER`, `NONE` |
| `allowAuthors` | `[]`: authors with no commit in the repo yet whose PRs are reviewed anyway (read-only); **Allow** on a row adds one |
| `ignoreAuthors` | `[]`: authors whose PRs are not reviewed and whose comments start no run (bots are never reviewed) |
| `skipLabels` | `[]`: repo labels the agent never picks and the plugin never adds, such as a label that fits every PR of the repo |
| `secretFiles` | `[]`: `KEY=VALUE` files whose secret-named values join the secret scan, for example `["~/.config/secrets.sh"]` |
| `skills` | `{"default": []}`: per repo, or `default`, the [review skills](#review-skills) the prompt names and the skill check checks. None: general judgment, and no check. An older `requiredSkills` reads as `skills.default` |
| `skillsFrom` | `{}`: per repo, [where the review skills come from](#which-copy-of-the-skills): `"base"` (the default) or an open PR's number |
| `context` | `{}`: per repo, its [context repos](#context-repos), each `owner/repo` or `owner/repo@branch`. None: no context repos |
| `autoPublish` | `true`: publish a review when it ends, a read-only one too; `false` holds every review for **Publish**. A review of your own PR is always held |
| `promptFile` | `null`: a replacement for [`review-prompt.md`](review-prompt.md), edited only in the file |

The plugin keeps its state and its record of each PR in `~/.local/share/cloudcli-pr-review/`, and
the context repos in `~/.cache/cloudcli-pr-review/repos/`. State written by an older version of the
plugin, with its older field names, is read as it is.

## CloudCLI patches

The plugin runs on plain CloudCLI. Four patches from
[cloudcli-kit](https://github.com/liran-funaro/cloudcli-kit) add the rest; see
[how the kit patches CloudCLI](https://github.com/liran-funaro/cloudcli-kit#how-the-patching-works).
The plugin learns that a patch is there only by using it, so the setup view and the Settings panel
list each as `checked on first use` until then, and then as `present` (or `missing`, for 28 and
29).

- **Patch 28, auto mode in the Agent API.** Trusted authors' PRs run in auto mode, so they may build
  and run tests, and the fixer always runs in it. Without it, the Agent API refuses auto mode: a
  trusted PR waits (`the Agent API refused auto mode: launcher patch 28 is not applied`), the tab
  says the patch is missing, and the fix loop can't start.
- **Patch 29, session archive, move and remove in the Agent API.** It puts a merged or closed PR
  away (sessions moved and archived, worktree removed) and removes it after `pruneDays`. The move
  also needs the kit's `kit-agents.js`. Without it, the tab says the patch is missing, and finished
  PRs keep their sessions and worktrees.
- **Patch 30, a badge on plugin tabs.** The red count on the tab of the PRs that need you. Without
  it, only the blue dots inside the tab show them.
- **Patch 31, the sidebar's Reviews tab.** Review sessions get a tab of their own in CloudCLI's
  sidebar, after Conversations (see the kit's
  [Reviews tab](https://github.com/liran-funaro/cloudcli-kit#the-reviews-tab)). The kit finds them
  by their folder, which ends `.pr-review.<N>`: the worktree the plugin makes for each PR. Without
  it, review sessions sit in the ordinary session list. The plugin never sees this patch, so it is
  listed without a state.

## Checks

`check.mjs` checks the plugin's decisions, its server against a fake GitHub, git and CloudCLI, and
its tab. It never writes to GitHub.

```sh
node check.mjs                                              # offline; exit 13 means a check hung
node check.mjs --dom /tmp/jsdom-check/node_modules/jsdom    # renders the tab
node check.mjs --live                                       # adds read-only calls
```

`--dom` takes the directory of a jsdom package, and needs jsdom 26.1.0 installed outside the repo,
for example with `npm i --prefix /tmp/jsdom-check jsdom@26.1.0`. It runs only the tab's render
test. `--live` runs the offline checks first, then makes read-only calls to GitHub through `gh`,
clones a repo into a temp folder, and reads CloudCLI's session database; nothing it calls writes.
It reads the repo named by `PR_REVIEW_LIVE_REPO=owner/repo`, or else the first repo your config
watches, as the login `gh` is logged in as. The repo needs at least one open PR.

## License

MIT: see [LICENSE](LICENSE).
