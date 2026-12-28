# Failed checks and flaky tests: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a check fails on a watched PR, the reviewer judges each failure (real, flaky test, flaky environment, test bug), and the plugin re-runs jobs, opens or counts issues, and backs off on environment failures, as the spec says.

**Architecture:** A new pure module `checks.mjs` holds the decisions: log trimming, the issue list, the block's `checks` validation, the per-PR CI record and its state machine, and the issue counter. `io.mjs` gains the GitHub reads and writes. `server.mjs` wires them in two places:
- the review run: `prepare` writes `checks.md` and `flaky-issues.md`, `check` validates, and `actOnChecks` acts after the write;
- the poll: `ciPoll` follows up on re-runs and backoffs, files issues, and raises the `checks` reason.

**Tech Stack:** Node.js ESM, no dependencies. `gh api` through `io.mjs`'s `run`/`rest`. Tests in `check.mjs` (custom runner, `assert/strict`, fake `world()`).

**Spec:** `docs/specs/2026-12-28-pr-review-flaky-checks-design.md`

## Global Constraints

- Verdicts are exactly `real`, `flaky-test`, `flaky-env`, `test-bug`.
- Re-runs for `flaky-test` and `test-bug`: at most **2 per head**, per job.
- `flaky-env`: re-run after a backoff, with no cap while the head is the same: `ENV_BACKOFF_MIN = [5, 15, 45, 180]` (minutes; the last value repeats). These re-runs don't count against the cap.
- On first sight, a failure whose job completed more than **24 hours** ago is recorded as judged and never triaged.
- Re-run endpoint: `POST /repos/{repo}/actions/jobs/{job_id}/rerun`.
- The counter block sits between `<!-- pr-review:flaky-count -->` and `<!-- /pr-review:flaky-count -->`, opens with `<sub>🤖 AI-generated</sub>`, then `**Seen flaking: N times** (counted by the PR review plugin)` (`**Seen failing: …**` for a test bug; `1 time` singular). Then one line per occurrence: `- <YYYY-MM-DD>, #<PR>, [run <runId>](<job url>) (<job name>)`.
- The plugin changes nothing in an issue outside its counter block.
- A new issue's body opens with the AI-generated mark (`L.withMark(body, 'agent')`).
- Failure logs appear in `<details>` (the prompt tells the agent to; `checks.md` fences them as data).
- Issue text goes through the existing secret scan (`L.findSecrets` with `secretsFor`) before any issue write. A hit means no write, and the note names the secret by name, never its value.
- The agent never calls GitHub. Every read and write is the plugin's.
- Commits: `<area>: <what is true now>`, a prose body whose last sentence names the check, `git commit -s -F <file>`, no AI trailers. Files are added by name. Run `node check.mjs` and `node check.mjs --dom /tmp/jsdom-check/node_modules/jsdom` before each commit, and `--live` after `io.mjs` changes.

## Review Focus

1. **A re-run gives the job a new id.** A job is tracked by `jobKey = <runId>/<job name>`, never by id. Test in Task 2: `ci: a re-run's new job id is the same job`.
2. **A person edits the issue between two occurrences.** Their text survives, and only the block changes. Test in Task 1: `counter: text outside the block, edited since, is kept`.
3. **GitHub refuses a re-run** (no write access, or the run is still in progress). The re-run is still counted, so it can't loop, and the row's note says why. Test in Task 5: `ci poll: a refused re-run is counted and noted`.
4. **A secret shows up in a log quoted in an issue.** The issue is not written. Test in Task 5: `ci poll: a secret in the issue text stops the write`.
5. **A log that can't be read** (expired, or HTTP 410). `checks.md` says so, and the job is still judged. Test in Task 4: `ci run: an unreadable log is said so`.

---

### Task 1: `checks.mjs`: logs, issue list and the counter

**Files:**
- Create: `checks.mjs`
- Test: `check.mjs` (a new `...(() => [...])()` group near the top of `tests`)

**Interfaces:**
- Produces, all exported from `checks.mjs`:
  - `LOG_LINES = 150`, `LOG_BYTES = 16000`
  - `COUNT_OPEN`, `COUNT_CLOSE`: the two marker strings above
  - `trimLog(text: string) => string`: strips ANSI codes and each line's leading `YYYY-MM-DDThh:mm:ss.fffffffZ ` timestamp, keeps the last `LOG_LINES` lines, then at most the last `LOG_BYTES` characters
  - `isTrackedIssue({title, labels: string[], body}) => boolean`: title matches `/^\[(flaky[ -]test|test bug)\]/i`, or a label matches `/flaky/i`, or the body contains `COUNT_OPEN`
  - `issuesMd(issues: {number, state, title, labels, body}[]) => string`: one `### #<n> (<state>) <title>` section each, with its labels and the first 600 characters of the body, fenced as data
  - `occurrenceLine({at: ms, pr: number, url: string, runId: number, job: string}) => string`
  - `withCounter(body: string, line: string, kind: 'flaky-test'|'test-bug') => string`

- [ ] **Step 1: Write the failing tests**

```js
['counter: the first occurrence appends a marked block, and the text above is kept', () => {
  const line = CK.occurrenceLine({ at: Date.parse('2026-12-28T10:07:25Z'), pr: 1001, url: 'https://github.com/O/r/actions/runs/52266999900/job/161648050853', runId: 52266999900, job: 'Integration Tests (yugabyte)' });
  assert.equal(line, '- 2026-12-28, #1001, [run 52266999900](https://github.com/O/r/actions/runs/52266999900/job/161648050853) (Integration Tests (yugabyte))');
  assert.equal(CK.withCounter('Observed failure', line, 'flaky-test'),
    `Observed failure\n\n${CK.COUNT_OPEN}\n<sub>🤖 AI-generated</sub>\n\n**Seen flaking: 1 time** (counted by the PR review plugin)\n${line}\n${CK.COUNT_CLOSE}`);
}],
['counter: text outside the block, edited since, is kept', () => {
  const one = CK.withCounter('A', '- l1', 'flaky-test');
  const two = CK.withCounter(one.replace('A', 'A, edited') + '\n\nfooter by a person', '- l2', 'flaky-test');
  assert.match(two, /^A, edited\n/);
  assert.match(two, /\*\*Seen flaking: 2 times\*\*[^\n]*\n- l1\n- l2\n/);
  assert.match(two, /footer by a person$/);
  assert.equal(two.split(CK.COUNT_OPEN).length, 2, 'one block');
  assert.match(CK.withCounter('B', '- l', 'test-bug'), /\*\*Seen failing: 1 time\*\*/);
}],
['issues: tracked ones by title, label or the plugin\'s block; the list is data', () => {
  const t = (o) => CK.isTrackedIssue({ title: 'x', labels: [], body: '', ...o });
  assert.deepEqual([t({ title: '[flaky test] TestA: x' }), t({ title: '[Flaky-Test] TestB' }), t({ title: '[test bug] TestC' }), t({ labels: ['flaky-test'] }),
    t({ body: `x ${CK.COUNT_OPEN}` }), t({ title: 'TestD is flaky' })], [true, true, true, true, true, false]);
  assert.match(CK.issuesMd([{ number: 781, state: 'OPEN', title: '[flaky test] T', labels: ['flaky-test'], body: 'b'.repeat(900) }]), /### #781 \(OPEN\) \[flaky test\] T/);
}],
['logs: timestamps and colours go, only the tail stays', () => {
  const log = Array.from({ length: 400 }, (_, i) => `2026-12-28T10:07:25.1234567Z \u001b[31mline ${i}\u001b[0m`).join('\n');
  const t = CK.trimLog(log);
  assert.equal(t.split('\n').length, CK.LOG_LINES);
  assert.match(t, /^line 250\n/);
  assert.ok(CK.trimLog('x'.repeat(50000)).length <= CK.LOG_BYTES);
}],
```

- [ ] **Step 2: Run them and watch them fail**

Run: `node check.mjs`
Expected: it fails at import: `checks.mjs` doesn't exist.

- [ ] **Step 3: Write `checks.mjs` with the exports above.** It has no imports, like `logic.mjs`. `withCounter` reads the existing `- ` lines between the markers, appends `line`, and rewrites the block in place. When there's no block, it appends `\n\n` and the block.

- [ ] **Step 4: Run the checks**

Run: `node check.mjs`
Expected: exit 0, with the four tests `ok`.

- [ ] **Step 5: Commit** `checks.mjs` and `check.mjs`, subject `checks: the flaky-issue counter, the issue list and log trimming`.

---

### Task 2: `checks.mjs`: the block's `checks`, the CI record and its state machine

**Files:**
- Modify: `checks.mjs`
- Test: `check.mjs` (the same group)

**Interfaces:**
- Consumes, from Task 1: nothing beyond the module.
- A job, as `io.headJobs` returns it (Task 3): `{runId, attempt, jobId, name, workflow, status, conclusion, completedAt: ms|null, failedStep: string|null, url}`.
- Produces:
  - `RERUNS = 2`, `ENV_BACKOFF_MIN = [5, 15, 45, 180]`, `OLD_MS = 86400000`, `VERDICTS = ['real', 'flaky-test', 'flaky-env', 'test-bug']`
  - `jobKey(job) => \`${job.runId}/${job.name}\``
  - `failed(job) => boolean`: `status === 'completed'` and `conclusion` is one of `failure`, `timed_out`
  - `emptyCi(head) => {head, judged: {}, reruns: {}, pending: [], env: {}, ask: {}}`
    - `judged`: keys are `<jobKey>#<attempt>`.
    - `reruns`: `jobKey` to a count.
    - `pending`: entries `{key, jobId, runId, name, test, verdict, issue}` (`name` is the job's name; a block entry's `job` is its id).
    - `env`: `jobKey` to `{tries, nextAt, step}`.
    - `ask`: `jobKey` to `'reruns-failed'`, `'rerun-passed'` or `'env-changed'`, the note the agent gets.
  - `toJudge(ci, jobs, now) => {ci, jobs}`: the failed jobs not yet judged. Those older than `OLD_MS` are marked judged and left out.
  - `checksErrors(checks, {jobs, issues: Set<number>, mustFlaky: Set<number>}) => string[]`. `jobs` are the ones `toJudge` returned. `mustFlaky` holds job ids whose `ask` note is `'rerun-passed'`.
  - `record(ci, checks, jobs, now) => {ci, reruns: number[] /* job ids */, files: entry[]}`: marks the jobs judged and applies the spec's rules per job. Any `real` means nothing happens. Any `flaky-test` or `test-bug` means a re-run while under `RERUNS`, plus the pending entries. When the cap is already spent, `test-bug` entries go to `files` and `flaky-test` gets no issue. A job whose `ci.ask[key]` is `'rerun-passed'` is not re-run: its `flaky-test` entries go to `files` at once, and the `ask` note is cleared. Every recorded job's `ask` note is cleared. Only `flaky-env` sets `env[key] = {tries: 0, nextAt: now + 5 min, step: job.failedStep}`.
  - `followUp(ci, jobs, now) => {ci, reruns: number[], files: entry[], notes: string[]}`. It resets to `emptyCi` when the head changed (the caller passes `ci` with the old head and the jobs of the new one; the caller resets). It runs per pending or env `jobKey`, on the job's latest attempt:
    - Pending, and it passed: `flaky-test` entries go to `files`. `test-bug` entries are dropped and `ask[key] = 'rerun-passed'` is set.
    - Pending, and it failed with `reruns < RERUNS`: re-run, and mark that attempt judged.
    - Pending, and it failed with the cap spent: `test-bug` entries go to `files`. Any `flaky-test` sets `ask[key] = 'reruns-failed'` and leaves that attempt unjudged.
    - Env, and it failed with `failedStep === env.step`: once `now >= nextAt`, re-run, `tries++`, `nextAt = now + ENV_BACKOFF_MIN[min(tries, 3)]` minutes, and mark the attempt judged.
    - Env, and it failed at another step: drop the env entry, set `ask[key] = 'env-changed'`, and leave the attempt unjudged.
    - Env, and it passed: drop the env entry.
    - Still running: wait.

- [ ] **Step 1: Write the failing tests** (one fixture: `job = (o) => ({ runId: 9, attempt: 1, jobId: 100, name: 'IT', workflow: 'CI', status: 'completed', conclusion: 'failure', completedAt: T, failedStep: 'Run make test', url: 'u', ...o })`)

```js
['ci: checks needs one entry per failed job, valid verdicts, and issues only where they belong', () => {
  const ctx = { jobs: [job()], issues: new Set([781]), mustFlaky: new Set() };
  assert.match(CK.checksErrors(undefined, ctx).join(), /"checks" is required/);
  assert.match(CK.checksErrors([], ctx).join(), /job 100 has no entry/);
  assert.match(CK.checksErrors([{ job: 5, verdict: 'real', why: 'x' }], ctx).join(), /unknown job 5/);
  assert.match(CK.checksErrors([{ job: 100, verdict: 'odd', why: 'x' }], ctx).join(), /verdict/);
  assert.match(CK.checksErrors([{ job: 100, verdict: 'flaky-test', why: 'x' }], ctx).join(), /needs "issue"/);
  assert.match(CK.checksErrors([{ job: 100, verdict: 'flaky-env', why: 'x', issue: 781 }], ctx).join(), /"issue" only on flaky-test and test-bug/);
  assert.match(CK.checksErrors([{ job: 100, verdict: 'flaky-test', why: 'x', issue: 9 }], ctx).join(), /#9 is not in flaky-issues\.md/);
  assert.deepEqual(CK.checksErrors([{ job: 100, verdict: 'flaky-test', test: 'TestA', why: 'x', issue: 781 }], ctx), []);
  assert.match(CK.checksErrors([{ job: 100, verdict: 'test-bug', why: 'x', issue: 781 }], { ...ctx, mustFlaky: new Set([100]) }).join(), /a re-run passed: judge it flaky-test/);
}],
['ci: an old failure is judged on sight and never triaged', () => {
  const r = CK.toJudge(CK.emptyCi('h1'), [job({ completedAt: T - CK.OLD_MS - 1 }), job({ runId: 8, jobId: 101 })], T);
  assert.deepEqual([r.jobs.map((j) => j.jobId), Object.keys(r.ci.judged)], [[101], ['9/IT#1']]);
}],
['ci: flaky re-runs at most twice per head; a pass files the issue', () => {
  const issue = { title: '[flaky test] TestA: x', body: 'b', labels: [] };
  let r = CK.record(CK.emptyCi('h1'), [{ job: 100, verdict: 'flaky-test', test: 'TestA', why: 'x', issue }], [job()], T);
  assert.deepEqual([r.reruns, r.files, r.ci.reruns['9/IT'], r.ci.pending.length], [[100], [], 1, 1]);
  r = CK.followUp(r.ci, [job({ attempt: 2, jobId: 200 })], T);
  assert.deepEqual([r.reruns, r.ci.reruns['9/IT']], [[200], 2], 'failed again: the second re-run');
  r = CK.followUp(r.ci, [job({ attempt: 3, jobId: 300 })], T);
  assert.deepEqual([r.reruns, r.files, r.ci.ask['9/IT']], [[], [], 'reruns-failed'], 'cap spent: the agent is asked, no issue');
  assert.deepEqual(CK.toJudge(r.ci, [job({ attempt: 3, jobId: 300 })], T).jobs.map((j) => j.jobId), [300]);
  const pass = CK.followUp(CK.record(CK.emptyCi('h1'), [{ job: 100, verdict: 'flaky-test', test: 'TestA', why: 'x', issue: 781 }], [job()], T).ci,
    [job({ attempt: 2, jobId: 200, conclusion: 'success' })], T);
  assert.deepEqual([pass.files.map((f) => [f.test, f.issue]), pass.ci.pending], [[['TestA', 781]], []]);
}],
['ci: a re-run\'s new job id is the same job', () => {
  const r = CK.record(CK.emptyCi('h1'), [{ job: 100, verdict: 'flaky-test', test: 'TestA', why: 'x', issue: 781 }], [job()], T);
  assert.equal(CK.followUp(r.ci, [job({ attempt: 2, jobId: 999, conclusion: 'success' })], T).files.length, 1);
}],
['ci: a test bug is filed when its re-runs fail, and turns flaky when one passes', () => {
  const bug = [{ job: 100, verdict: 'test-bug', test: 'TestOld', why: 'x', issue: 781 }];
  let r = CK.record(CK.emptyCi('h1'), bug, [job()], T);
  r = CK.followUp(r.ci, [job({ attempt: 2, jobId: 200 })], T);
  r = CK.followUp(r.ci, [job({ attempt: 3, jobId: 300 })], T);
  assert.deepEqual(r.files.map((f) => [f.verdict, f.issue]), [['test-bug', 781]]);
  const passed = CK.followUp(CK.record(CK.emptyCi('h1'), bug, [job()], T).ci, [job({ attempt: 2, jobId: 200, conclusion: 'success' })], T);
  assert.deepEqual([passed.files, passed.ci.ask['9/IT']], [[], 'rerun-passed']);
  const again = CK.record(passed.ci, [{ job: 200, verdict: 'flaky-test', test: 'TestOld', why: 'passed on re-run', issue: 781 }], [job({ attempt: 2, jobId: 200, conclusion: 'success' })], T);
  assert.deepEqual([again.reruns, again.files.map((f) => f.verdict)], [[], ['flaky-test']], 'filed at once: the passing re-run is on record');
}],
['ci: a real failure in a job stops its re-run; its flaky tests get no issue', () => {
  const r = CK.record(CK.emptyCi('h1'), [{ job: 100, verdict: 'real', test: 'TestP', why: 'x' }, { job: 100, verdict: 'flaky-test', test: 'TestA', why: 'x', issue: 781 }], [job()], T);
  assert.deepEqual([r.reruns, r.files, r.ci.pending], [[], [], []]);
}],
['ci: an environment failure re-runs on a backoff, with no cap, until it fails another way', () => {
  let r = CK.record(CK.emptyCi('h1'), [{ job: 100, verdict: 'flaky-env', why: 'rate limit' }], [job({ failedStep: 'Pull image' })], T);
  assert.deepEqual([r.reruns, r.ci.env['9/IT'].nextAt], [[], T + 5 * min]);
  assert.deepEqual(CK.followUp(r.ci, [job({ failedStep: 'Pull image' })], T + 4 * min).reruns, [], 'not yet');
  r = CK.followUp(r.ci, [job({ failedStep: 'Pull image' })], T + 5 * min);
  assert.deepEqual([r.reruns, r.ci.env['9/IT'].nextAt], [[100], T + 20 * min]);
  for (let k = 0; k < 6; k++) r = CK.followUp(r.ci, [job({ attempt: k + 2, jobId: 200 + k, failedStep: 'Pull image' })], r.ci.env['9/IT'].nextAt);
  const before = r.ci.env['9/IT'].nextAt;
  r = CK.followUp(r.ci, [job({ attempt: 8, jobId: 800, failedStep: 'Pull image' })], before);
  assert.deepEqual([r.reruns, r.ci.env['9/IT'].nextAt - before], [[800], 180 * min], 'still going, every 3 hours');
  assert.equal(r.ci.reruns['9/IT'] ?? 0, 0, 'not against the cap');
  const other = CK.followUp(r.ci, [job({ attempt: 9, jobId: 900, failedStep: 'Run make test' })], T + 99 * 60 * min);
  assert.deepEqual([other.reruns, other.ci.env['9/IT'], other.ci.ask['9/IT']], [[], undefined, 'env-changed']);
}],
```

- [ ] **Step 2: Run them and watch them fail**

Run: `node check.mjs`
Expected: the seven new tests fail with `CK.checksErrors is not a function` (and the like).

- [ ] **Step 3: Write `checksErrors`, `toJudge`, `record` and `followUp` in `checks.mjs`**, following the interfaces above. A job is given by an entry's `job`, which is its current `jobId`. `record` maps it to `jobKey` through `jobs`.

- [ ] **Step 4: Run the checks**

Run: `node check.mjs`
Expected: exit 0.

- [ ] **Step 5: Commit**, subject `checks: verdicts, re-runs and backoff decided per job`.

---

### Task 3: `io.mjs`: jobs, logs, re-runs and issues

**Files:**
- Modify: `io.mjs`
- Test: `check.mjs` (the `--live` group, read-only)

**Interfaces:**
- Produces:
  - `headJobs(repo, sha) => job[]`: the latest attempt's jobs of every Actions run at `sha` (`actions/runs?head_sha=` and then each run's `/jobs`, default `filter=latest`), shaped as in Task 2. `failedStep` is the name of the first step with `conclusion === 'failure'`, and `url` is the job's `html_url`.
  - `jobLog(repo, jobId) => string`: `gh api repos/{repo}/actions/jobs/{id}/logs`. It throws on failure, and the caller handles that.
  - `rerunJob(repo, jobId) => void`: the POST in Global Constraints.
  - `otherFailures(repo, sha) => {name, conclusion}[]`: check runs whose app isn't `github-actions` and whose conclusion is `failure` or `timed_out`, plus commit statuses in `failure` or `error`.
  - `trackedIssues(repo) => {number, state, title, labels, body}[]`: two searches (`repo:R is:issue flaky` and `repo:R is:issue "test bug"`, 100 each), merged by number and filtered with `CK.isTrackedIssue`. `state` is upper case, as in Task 1's test.
  - `getIssue(repo, n) => {number, state, body}`, `createIssue(repo, {title, body, labels}) => number`, `updateIssue(repo, n, {body, state?}) => void`.

- [ ] **Step 1: Write the failing live test**

```js
['live: headJobs and trackedIssues read real shapes (read-only)', async () => {
  const prs = await io.listOpenPRs(repo, me);
  const jobs = prs.length ? await io.headJobs(repo, prs[0].headSha) : [];
  for (const j of jobs) {
    assert.ok(Number.isInteger(j.runId) && Number.isInteger(j.jobId) && Number.isInteger(j.attempt) && typeof j.name === 'string');
    assert.ok(j.completedAt === null || Number.isFinite(j.completedAt));
  }
  const issues = await io.trackedIssues(repo);
  assert.ok(issues.every((i) => Number.isInteger(i.number) && ['OPEN', 'CLOSED'].includes(i.state) && Array.isArray(i.labels)));
  console.log(`  ${jobs.length} jobs at #${prs[0]?.number}, ${issues.length} tracked issues`);
}],
```

- [ ] **Step 2: Run it and watch it fail**

Run: `node check.mjs --live`
Expected: `not ok live: headJobs and trackedIssues …` with `io.headJobs is not a function`.

- [ ] **Step 3: Write the functions above in `io.mjs`.** `rest` already pages; for the object-shaped pages of the runs and jobs lists, take `workflow_runs` and `jobs` from each page.

- [ ] **Step 4: Run the checks**

Run: `node check.mjs --live`, then `node check.mjs`
Expected: both exit 0.

- [ ] **Step 5: Commit**, subject `io: Actions jobs, their logs and re-runs, and the repo's flaky issues`.

---

### Task 4: the review run judges failed checks

**Files:**
- Modify: `server.mjs` (`REASONS`, `prepare`, `check`, `review`, `applyFromSession`, and a new `actOnChecks` and `fileIssue`), `review-prompt.md`, `README.md`
- Test: `check.mjs` (server tests with `world()`). Add fakes `headJobs: async () => []`, `jobLog: async () => ''`, `rerunJob`, `otherFailures: async () => []`, `trackedIssues: async () => []`, `getIssue`, `createIssue`, `updateIssue`, logging each the way `approveRun` does.

**Interfaces:**
- Consumes, from Tasks 1 and 2: `CK.toJudge`, `CK.checksErrors`, `CK.record`, `CK.trimLog`, `CK.issuesMd`, `CK.withCounter`, `CK.occurrenceLine`, `CK.emptyCi`. From Task 3: the io functions.
- Produces:
  - `REASONS.checks = 'checks failed: read checks.md and judge each failure as the prompt\'s "Failed checks" says'`
  - `prepare` returns `checkJobs: job[]` (from `toJudge` on `e.ci`, reset when `e.ci.head !== head`), `issueNumbers: Set<number>` and `mustFlaky: Set<number>`.
  - `checks.md` holds, for each job in `checkJobs`: `## <workflow> / <name> (job <jobId>, run <runId>, attempt <attempt>)`, any `ask` note, the trimmed log fenced as data (or `The log could not be read: <message>`), then `## Other failed checks` from `otherFailures`. `flaky-issues.md` is `CK.issuesMd(await io.trackedIssues(repo))`. With no `checkJobs`, both files are removed.
  - `async function fileIssue(e, entry, deps) => string`: the note. It creates the issue, or reopens a closed one, and adds the occurrence line through `withCounter`. Labels are filtered to the repo's. The secret scan runs first. It returns `flaky: opened #N`, `flaky: counted on #N (k)`, `test bug: …`, or `issue not filed: <why>`.
  - `async function actOnChecks(e, c, block, deps, run) => void`: `CK.record`, then `io.rerunJob` for each re-run (a refusal is noted and counted), then `fileIssue` for each entry in `files`. It stores `e.ci` and pushes the notes to `run.details`.

- [ ] **Step 1: Write the failing tests**

```js
['ci run: a failed job is in checks.md and the block must judge it; a flaky one is re-run', async () => {
  const j = { runId: 9, attempt: 1, jobId: 100, name: 'IT', workflow: 'CI', status: 'completed', conclusion: 'failure', completedAt: T, failedStep: 'Run make test', url: 'https://github.com/O/r/actions/runs/9/job/100' };
  const w = world({ replies: [block({ body: '', comments: [] }), block({ body: '', comments: [], checks: [{ job: 100, verdict: 'flaky-test', test: 'TestA', why: 'timing', issue: 781 }] })],
    io: { headJobs: async () => [j], jobLog: async () => '2026-12-28T10:07:25.1Z --- FAIL: TestA', trackedIssues: async () => [{ number: 781, state: 'OPEN', title: '[flaky test] TestA: x', labels: ['flaky-test'], body: 'b' }] } });
  w.deps.config.skills = { default: [] };
  await S.runOne(K, w.deps);
  const md = fs.readFileSync(path.join(w.ctx, 'checks.md'), 'utf8');
  assert.match(md, /## CI \/ IT \(job 100, run 9, attempt 1\)/);
  assert.match(md, /--- FAIL: TestA/);
  assert.match(fs.readFileSync(path.join(w.ctx, 'flaky-issues.md'), 'utf8'), /#781/);
  assert.match(w.calls.runAgent[1].message, /"checks" is required/, 'a block that does not judge it is sent back');
  assert.deepEqual(w.calls.rerunJob, [[REPO, 100]]);
  assert.deepEqual([w.pr1().ci.reruns['9/IT'], w.pr1().ci.pending.length], [1, 1]);
}],
['ci run: an unreadable log is said so', async () => {
  // as above, with jobLog: async () => { throw new Error('HTTP 410'); }; checks.md matches /The log could not be read: HTTP 410/
}],
['ci run: a real failure is a comment, and nothing is re-run', async () => {
  // a block with checks [{job:100, verdict:'real', why:'x'}] and a keyed comment: rerunJob is never called, and applyPlan gets the comment
}],
```

The two sketched tests use the first test's fixture, with only the noted change.

- [ ] **Step 2: Run them and watch them fail**

Run: `node check.mjs`
Expected: the three tests fail: `checks.md` is missing.

- [ ] **Step 3: Wire it in.**
  - `prepare` calls `io.headJobs(e.repo, head)`. When `toJudge` leaves jobs, it fetches each log (`CK.trimLog`) and writes both files, and adds the `pr.md` note `Checks failed at this head: read checks.md and judge each failure as the prompt's "Failed checks" says.`
  - `check()` passes `CK.checksErrors(block.checks, …)` when `c.checkJobs.length`, unless `seen && block.checks === undefined` (a block from the session).
  - `review()` and `applyFromSession` call `actOnChecks` right after `write`, next to `approveCI`.
  - The prompt gets a `## Failed checks` section covering the spec's "What the agent gets" rules and the four verdicts. Logs go in `<details>`, real failures become keyed comments, and the agent never blames the author for a non-real failure. The output-block rules gain one bullet for `checks`.
  - The README gets a "Failed checks" paragraph after the CI-approval one.

- [ ] **Step 4: Run the checks**

Run: `node check.mjs` and `node check.mjs --dom /tmp/jsdom-check/node_modules/jsdom`
Expected: both exit 0.

- [ ] **Step 5: Commit**, subject `review: the reviewer judges each failed check, and flaky jobs are re-run`.

---

### Task 5: the poll follows up, files issues and raises `checks`

**Files:**
- Modify: `server.mjs` (`pollOnce`, `statusJson`)
- Test: `check.mjs`

**Interfaces:**
- Consumes: `CK.followUp`, `CK.toJudge`, `CK.emptyCi` (Task 2), `fileIssue` (Task 4), `io.headJobs` and `io.rerunJob` (Task 3).
- Produces:
  - In the poll's read phase, `io.headJobs(repo, pr.headSha)` runs for each PR whose `checksState` is `FAILURE` or `ERROR`, or whose `e.ci` has pending or env entries. A failure there is logged and skips that PR's CI step only.
  - After the `forEach`, `async function ciPoll(e, pr, jobs, deps)`:
    - It resets `e.ci` on a new head, runs `CK.followUp`, then the re-runs and `fileIssue`.
    - If `toJudge` still leaves jobs, it sets `needsRun` with reason `checks`, under the same guards as the other reasons (not blocked, not busy, no open fix round).
    - Its notes go to `e.ciNote`.
  - `statusJson`'s `statusDetail` becomes `[e.statusDetail, e.ciNote].filter(Boolean).join('; ')`. `ciNote` clears on a new head.

- [ ] **Step 1: Write the failing tests**

```js
['ci poll: an unjudged failure queues a run with reason checks', async () => { /* checksState FAILURE, headJobs [j], no e.ci: needsRun true, reasons include 'checks' */ }],
['ci poll: a passing re-run files the issue and says so', async () => {
  // e.ci = record(...).ci with a pending flaky-test entry for issue 781; headJobs returns the job's attempt 2 as success
  // getIssue → {number: 781, state: 'CLOSED', body: 'b'}: updateIssue gets state 'open' and a body with /Seen flaking: 1 time/; /status detail ends /flaky: counted on #781 \(1\)/
}],
['ci poll: a new issue opens with the AI mark, the agent\'s text, then the counter', async () => { /* pending entry with issue {title, body: 'Observed failure', labels: ['flaky-test', 'nope']}, re-run passed: createIssue gets labels ['flaky-test'] (the repo's only) and a body matching /^<sub>🤖 AI-generated<\/sub>\n\nObserved failure\n\n<!-- pr-review:flaky-count -->/ ; detail /flaky: opened #\d+/ */ }],
['ci poll: a refused re-run is counted and noted', async () => { /* rerunJob throws 'HTTP 403': e.ci.reruns counts it; /status detail matches /re-run refused: HTTP 403/ */ }],
['ci poll: a secret in the issue text stops the write', async () => { /* the pending entry's issue body holds 'cloudcli-key-123456': createIssue and updateIssue are never called; detail matches /issue not filed: secret \(value of apiKey\)/ */ }],
['ci poll: a new head starts over', async () => { /* e.ci.head 'h0', pr.headSha 'h1': e.ci is emptyCi('h1'), ciNote cleared */ }],
```

Each test uses `world()`, with `listOpenPRs` returning `mkPr(1, { checksState: … })`, then `await S.pollOnce(w.deps)` and an assertion on `w.pr1()` and `w.calls`, as each comment says.

- [ ] **Step 2: Run them and watch them fail**

Run: `node check.mjs`
Expected: the six tests fail.

- [ ] **Step 3: Write `ciPoll`** and the read-phase fetch, and change `statusJson`.

- [ ] **Step 4: Run the checks**

Run: `node check.mjs`, `node check.mjs --dom /tmp/jsdom-check/node_modules/jsdom`, then `node check.mjs --live`
Expected: all exit 0.

- [ ] **Step 5: Commit**, subject `review: a passing re-run files its flaky issue, and environment failures back off`.
