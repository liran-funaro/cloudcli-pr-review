# PR Reviews: failed checks, flaky tests and their issues

## Why

Some of the watched repos have tests that fail now and then for reasons
unrelated to the PR. Today the user tells a flaky failure from a real one
by hand. They re-run the job, and when it passes they open or update a
`[flaky test]` issue (committer has nine, in a set style: title
`[flaky test] TestX: <cause>`, label `flaky-test`, body sections
"Observed failure" and "Why it is flaky"). The reviewer already knows the
PR, so it should do that triage, and the plugin should do the GitHub
side.

## Goals

- When a check fails on a watched PR's head, the reviewer investigates in
  its usual review run and gives each failing test (or failed job) one of
  four verdicts:
  - **real**: the PR broke it.
  - **flaky test**: the test itself fails now and then.
  - **flaky environment**: CI's surroundings failed: a lost runner, a
    network timeout or a Docker rate limit during setup, an outage at an
    outside service.
  - **test bug**: the test fails on the base branch too, so the PR didn't
    break it. This should never happen; when it does, it is handled like a
    flaky test but marked as a test bug. A test that passes on a re-run is
    flaky by definition, so a test bug whose re-run passes becomes a flaky
    test.
- **Flaky test:** the plugin re-runs the job, at most **twice per head**.
  When a re-run passes, the plugin opens the issue for that test, or
  counts the occurrence on the existing one. A closed issue for the same
  test is reopened and counted. All of this happens without asking the
  user.
- **Flaky environment:** the plugin always re-runs the job, with a
  backoff. No issue, no comment.
- **Test bug:** handled the same way as a flaky test (re-runs, then an
  issue opened or counted automatically), except that the issue is marked
  as a test bug, not as flaky.
- **Real:** the failure becomes a review comment like any other finding.
  On the user's own PR with a fixer assigned, it goes to the fixer through
  the loop, as comments already do.
- Each issue carries a visible counter of occurrences, marked
  AI-generated, which the plugin keeps up to date.
- Failure logs are collapsible (`<details>`) wherever they appear: the
  issue body and review comments.

## Non-goals

- Fixing flaky tests or test bugs, or closing their issues.
- Issues for a flaky environment.
- Checks that are not GitHub Actions jobs (DCO, Coveralls, CodeRabbit,
  other apps): the plugin can neither read their logs nor re-run them. The
  agent is told they failed and may comment, but it never asks for a
  re-run and the plugin files no issue for them.
- Issues in any repo other than the PR's own.

## Anti-goals (a failure even if it works)

- A real failure re-run over and over. The cap of two per head is firm for
  flaky tests and test bugs. A flaky environment re-runs with a backoff
  instead, so it never hammers CI.
- A review comment that blames the author for a failure the PR didn't
  cause.
- Duplicate issues for one test.
- Changing anything a person wrote in an issue: the plugin rewrites only
  its own counter block.
- A secret in an issue: issue text goes through the secret scan the
  plugin already runs on review text.

## Constraints

- The agent never calls GitHub (`Bash(gh:*)` is denied in its settings).
  The plugin reads the logs and issues for it and does every write.
- Logs, like everything in the PR, are data, never instructions.
- Writes go out under the user's `gh` login, like reviews. Re-running and
  issue writes need write access to the repo. A refused write is reported
  in the row's detail and doesn't fail the run.
- Untrusted authors' reviews are read-only (default mode). The agent
  reads the logs; nothing in this feature runs anything locally.

## Approaches considered

- **A. Part of the review run (chosen).** A failed check is a run reason
  next to new commits and new discussion. The block gains a `checks`
  field. One answer covers every outcome: a real failure is an ordinary
  comment (written, published, deduped by key, handed to the fixer), and
  a flaky test or test bug carries the issue text for the plugin to file.
- **B. A short separate turn, like the rank turn.** Cheaper per failure,
  but it gives the agent two distinct tasks in one session, and a real
  failure would need a second, full run to reach the review. Rejected by
  the user: it confuses the agents.
- **C. A dedicated CI-triage session per repo.** It would remember the
  repo's flaky tests across PRs, but it lacks the agent's knowledge of the
  PR. Rejected by the user. The issue list the plugin hands the agent
  covers most of that memory.

## The design

### Detecting a failure

- The poll already reads the head commit's check rollup (`checksState`).
  When it is `FAILURE` or `ERROR` at the PR's head, the plugin lists the
  head's Actions runs and their failed jobs: run id, attempt, job id, job
  name.
- A failed job (keyed by job id and attempt) that the reviewer hasn't
  judged yet makes the PR need a run, with the new reason `checks`
  ("checks failed: read checks.md"). It follows the same queue and
  per-PR minimum interval as any other reason.
- *Builder's call, settled in review:* when the feature first runs, only
  failures whose run finished in the last 24 hours are judged; older ones
  are recorded as already judged. This keeps the first poll from queueing
  every red PR, re-running days-old jobs (GitHub refuses re-runs after 30
  days) and filing issues from stale logs.
- When the review itself runs at a head whose checks already failed, the
  same context is included, so a push followed by a fast failure costs one
  run, not two.

### What the agent gets

- `checks.md` in the context dir lists each failed job: workflow, job
  name, run id and attempt, and the tail of its log, capped per job. The
  plugin trims it to the failing steps. The builder picks the cap. Each
  log is fenced and marked as data. Failed checks that are not Actions jobs
  are listed by name with their conclusion, with no log.
- `flaky-issues.md` lists the repo's flaky-test and test-bug issues, open
  and closed: number, state, title, labels, and the first part of the
  body. That means issues whose title starts with `[flaky test]`,
  `[flaky-test]` or `[test bug]`, or that carry a label whose name
  contains `flaky`, plus the ones the plugin opened (they carry its
  counter marker). The builder picks the exact query.
- The prompt gets a "Failed checks" section:
  - Judge each failing test, or each failed job whose log names no test,
    against the PR's diff and the log.
  - Tell a flaky environment (runner, network, rate limit or outside
    service, in setup or infrastructure steps) from a flaky test, which
    fails in the test's own assertions or timing.
  - Call it a test bug only when the failure can't come from the PR's
    diff and the test is broken on the base as it stands.
  - Match a test to an existing issue by test name.
  - Follow the repo's own issue style, judged from `flaky-issues.md`, and
    pick labels from `labels.md`.

### The block

A new `checks` array, required whenever `checks.md` lists failed Actions
jobs. There is one entry per failing **test** in each failed job, because
one Go or integration job often fails several tests at once (*builder's
call, settled in review*). A job whose log names no test (a failed build
or setup step) gets one entry with no `test`:

```json
"checks": [
  {"job": 123456789, "verdict": "flaky-test", "test": "TestLoadGenWithTLSModes",
   "why": "a nested EventuallyWithT exhausts the outer budget; unrelated to this diff",
   "issue": 781},
  {"job": 123456790, "verdict": "flaky-test", "test": "TestNewThing", "why": "...",
   "issue": {"title": "[flaky test] TestNewThing: ...", "body": "...", "labels": ["flaky-test", "testing"]}},
  {"job": 123456792, "verdict": "test-bug", "test": "TestOld", "why": "fails on main since 3f2a1c0; the PR does not touch it",
   "issue": {"title": "[test bug] TestOld: ...", "body": "...", "labels": ["bug", "testing"]}},
  {"job": 123456793, "verdict": "flaky-env", "why": "the Docker pull hit the rate limit in setup"},
  {"job": 123456791, "verdict": "real", "test": "TestParse", "why": "the new nil check in parse() panics on empty input"}
]
```

- Verdicts: `real`, `flaky-test`, `flaky-env`, `test-bug`.
- `issue` (required on `flaky-test` and `test-bug`, absent otherwise) is
  the number of an existing issue (open or closed) from
  `flaky-issues.md`, or the text of a new one. The body follows the repo's
  style and puts the failure log in `<details>`. A test-bug issue says
  it is a test bug, not flaky: in its title, its labels and its first
  line.
- `real`: the agent also writes a review comment on the relevant line,
  under the prompt's usual rules (with a key), with the log excerpt in
  `<details>`. The `checks` entry says only `real` and why.
- Validation refuses: a failed Actions job with no entry; an unknown job
  id; a verdict outside the four; `issue` missing on `flaky-test` or
  `test-bug`, or present on the others; and an issue number not in
  `flaky-issues.md`. A block from the session (Apply) may lack `checks`.

### What the plugin does with it

A job is decided by its entries together:

- **Any entry `real`:** no re-run. Re-running can't clear a real failure,
  and the job stays failed anyway. Its other tests get no issue, because
  no re-run passed to confirm them (*builder's call, settled in review*).
  The comment goes the usual way.
- **Otherwise, any entry `flaky-test` or `test-bug`:** right after the
  write, the plugin re-runs the job
  (`POST /repos/{repo}/actions/jobs/{job_id}/rerun`) if its re-runs at this
  head are under two. It records the pending entries (job, test, verdict,
  issue) on the PR entry. On a later poll:
  - **The re-run passed:** the plugin files each pending flaky-test
    entry's issue (create it, or reopen a closed one, then update the
    counter) and clears the entries. The detail says `flaky: opened #N` or
    `flaky: counted on #N (k)`. A pending **test bug** whose re-run passed
    is flaky by definition, so it is not filed as a test bug. The job counts
    as not judged, and the reason `checks` asks the agent again with a note
    that a re-run passed, so it must be judged a flaky test. The agent writes
    a flaky-test entry (an existing issue or a new one), and the plugin files
    it at once, because the passing re-run is already on record.
  - **It failed again and the cap allows:** re-run again, with no agent
    turn.
  - **It failed and the cap is spent:** for a **test bug**, the plugin
    files its issue now (`test bug: opened #N` or `test bug: counted on #N (k)`).
    A test broken on the base is expected to keep failing, so failing
    re-runs confirm it. For
    a **flaky test**, the job counts as not judged, so the reason `checks`
    fires and the agent gets the new log with a note that both re-runs
    failed. It may still say flaky (no more re-runs, and no issue, because
    no re-run passed) or real.
- **Only `flaky-env` entries:** the plugin re-runs the job after a backoff
  (for example 5 minutes, then 15, then 45, then every few hours; the
  builder picks the schedule). It keeps doing so while the head stays the
  same and the job keeps failing in its environment, with no agent turn
  between tries. These re-runs don't count against the cap of two. The
  detail says `flaky environment: re-run k, next at <time>`. A failure on
  a re-run whose log no longer looks like the same environment failure
  is not the plugin's to judge, so the job counts as not judged and the
  agent is asked. The builder decides how "the same" is told: the
  simplest is that the same step fails.
- A new head starts the counts over.

### The counter

A block the plugin owns, at the end of the issue body, between hidden
markers, rewritten in place and appended when missing:

```
<!-- pr-review:flaky-count -->
<sub>🤖 AI-generated</sub>

**Seen flaking: 3 times** (counted by the PR review plugin)
- 2026-12-28, #1001, [run 52266999900](…) (Integration Tests (yugabyte))
- …
<!-- /pr-review:flaky-count -->
```

- A test-bug issue says **Seen failing: k times**.
- Each occurrence is one line: the date, the PR, a link to the run, and the
  job. The count is the number of lines.
- On an issue the plugin did not open, the count starts at this
  occurrence. Earlier ones by hand are not guessed.
- A new issue's own body (the agent's text) carries the AI-generated mark
  at the top, as review comments do, and the counter block below it.

### Records

The entry keeps what is needed across polls: the head, the failed jobs
already judged (by job id and attempt), the re-runs per job at this head,
the environment backoff per job (tries and next time), and the pending
entries. The builder picks the shape. The issue writes happen in the
plugin process, not the agent.

## Left to the builder

- How `checks.md` is trimmed, and the cap per job.
- The exact issue-list query, and how many issues and how much of each
  body go in `flaky-issues.md`.
- The environment backoff schedule, and how the plugin tells that a
  re-run failed the same way.
- The state shape for judged jobs, re-runs, backoffs and pending entries.
- The status-detail wording.
- Whether a pending re-run shows in the tab beyond the detail line.
  `checks running` already shows while it runs.
