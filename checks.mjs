// Failed checks: the decisions behind the reviewer's triage of a PR's failed CI jobs.
// No imports; the backend feeds these functions and acts on the answers (see server.mjs, ciPoll and actOnChecks).

// ---- Logs and the issue list the agent is shown

export const LOG_LINES = 150;
export const LOG_BYTES = 16000;

// The tail of a job's log, without the timestamp GitHub puts on every line or any terminal escape: colours, cursor
// moves, titles and links (OSC), and stray control characters. Tabs and newlines stay.
const ESCAPES = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[ -/]*[0-~]|[\x00-\x08\x0b-\x1f\x7f]/g;
export function trimLog(text) {
  const lines = String(text ?? '').replace(ESCAPES, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, '').split('\n');
  // The failing step ends at its exit line: what runs after it (cleanup, `if: always()` dumps) would push the failure out.
  const end = lines.findIndex((l) => l.startsWith('##[error]Process completed with exit code'));
  return lines.slice(0, end < 0 ? lines.length : end + 1).slice(-LOG_LINES).join('\n').slice(-LOG_BYTES);
}

// A fence longer than any run of backticks in the text, so the text can't close it.
export const fenced = (text, info = 'text') => {
  const ticks = '`'.repeat(Math.max(3, ...[...String(text).matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${ticks}${info}\n${text}\n${ticks}`;
};

export const COUNT_OPEN = '<!-- pr-review:flaky-count -->';
export const COUNT_CLOSE = '<!-- /pr-review:flaky-count -->';
const BLOCK = /<!-- pr-review:flaky-count -->[\s\S]*?<!-- \/pr-review:flaky-count -->/;

// An issue the plugin tracks: a flaky test's or a test bug's, by the repo's title style, a flaky label, or the plugin's own counter.
export const isTrackedIssue = ({ title = '', labels = [], body = '' }) => /^\[(flaky[ -]test|test bug)\]/i.test(title)
  || labels.some((l) => /flaky/i.test(l)) || String(body ?? '').includes(COUNT_OPEN);

export const issuesMd = (issues) => (issues.length
  ? issues.map((i) => [`### #${i.number} (${i.state}) ${i.title}`, `Labels: ${i.labels.join(', ') || 'none'}`, fenced(String(i.body ?? '').slice(0, 600))].join('\n')).join('\n\n')
  : 'No flaky-test or test-bug issues in this repo yet.') + '\n';

// ---- The counter the plugin keeps at the foot of an issue

export const occurrenceLine = ({ at, pr, url, runId, job }) => `- ${new Date(at).toISOString().slice(0, 10)}, #${pr}, [run ${runId}](${url}) (${job})`;

// The issue's body with one more occurrence in the plugin's block, which is rewritten in place (or appended):
// everything outside it stays as it was.
export const counted = (body) => (BLOCK.exec(String(body ?? ''))?.[0] ?? '').split('\n').filter((l) => l.startsWith('- ')).length;
export function withCounter(body, line, kind) {
  const text = String(body ?? '');
  const old = BLOCK.exec(text)?.[0] ?? '';
  const lines = [...old.split('\n').filter((l) => l.startsWith('- ')), line];
  const n = lines.length;
  const block = [COUNT_OPEN, '<sub>🤖 AI-generated</sub>', '',
    `**Seen ${kind === 'test-bug' ? 'failing' : 'flaking'}: ${n} time${n === 1 ? '' : 's'}** (counted by the PR review plugin)`, ...lines, COUNT_CLOSE].join('\n');
  return old ? text.replace(old, () => block) : `${text.trimEnd()}\n\n${block}`;
}

// ---- The CI record: what the reviewer judged, and what the plugin re-runs and files

export const RERUNS = 2; // per job and head, for a flaky test or a test bug
export const ENV_BACKOFF_MIN = [5, 15, 45, 180]; // a flaky environment's waits, the last one repeating
export const OLD_MS = 86400000; // a failure older than this when first seen is left alone
export const VERDICTS = ['real', 'flaky-test', 'flaky-env', 'test-bug'];
const MIN = 60000;
const ISSUED = ['flaky-test', 'test-bug'];

// A job across its re-runs: a re-run gets a new job id, but keeps its run and its name.
export const jobKey = (j) => `${j.runId}/${j.name}`;
export const failed = (j) => j.status === 'completed' && ['failure', 'timed_out'].includes(j.conclusion);
const done = (j) => `${jobKey(j)}#${j.attempt}`;
// `last`: the attempt the plugin last re-ran, per job, so a poll that still sees it waits for the new one.
export const emptyCi = (head) => ({ head, judged: {}, reruns: {}, last: {}, pending: [], env: {}, ask: {} });
const copy = (ci) => ({ ...emptyCi(ci.head), ...structuredClone(ci) });

// What the reviewer must judge: failed attempts not judged yet, and any job the plugin asks about again
// (a test bug whose re-run passed is asked about though it passed). A failure older than OLD_MS is judged on sight.
export function toJudge(ci0, jobs, now) {
  const ci = copy(ci0);
  const out = [];
  for (const j of jobs) {
    if (ci.judged[done(j)] || !(failed(j) || (ci.ask[jobKey(j)] && j.status === 'completed'))) continue;
    if (!ci.ask[jobKey(j)] && j.completedAt != null && now - j.completedAt > OLD_MS) ci.judged[done(j)] = true;
    else out.push(j);
  }
  return { ci, jobs: out };
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmpty = (s) => typeof s === 'string' && s.trim() !== '';

// The block's `checks`, against the jobs checks.md lists (`jobs`), the issue numbers flaky-issues.md lists,
// and the jobs whose re-run passed after a test-bug verdict (`mustFlaky`, by job id).
export function checksErrors(checks, { jobs, issues, mustFlaky = new Set() }) {
  if (!Array.isArray(checks)) return ['"checks" is required: one entry for each failed job in checks.md (by its job id), one per failing test'];
  const errs = [];
  const ids = new Set(jobs.map((j) => j.jobId));
  const judged = new Set();
  checks.forEach((c, i) => {
    const at = `checks[${i}]`;
    if (!isObj(c)) return errs.push(`${at} must be an object`);
    if (!ids.has(c.job)) return errs.push(`${at}: unknown job ${c.job}: use a job id from checks.md`);
    judged.add(c.job);
    if (!VERDICTS.includes(c.verdict)) return errs.push(`${at}.verdict must be one of ${VERDICTS.join(', ')}`);
    if (!nonEmpty(c.why)) errs.push(`${at} needs "why": one short sentence`);
    if (c.test !== undefined && !nonEmpty(c.test)) errs.push(`${at}.test must be the failing test's name`);
    if (mustFlaky.has(c.job) && c.verdict !== 'flaky-test') errs.push(`${at}: a re-run passed: judge it flaky-test (a test that passes on a re-run is flaky)`);
    if (!ISSUED.includes(c.verdict)) {
      if (c.issue !== undefined) errs.push(`${at}: "issue" only on flaky-test and test-bug`);
    } else if (c.issue === undefined) errs.push(`${at} (${c.verdict}) needs "issue": the number of one in flaky-issues.md, or {"title", "body", "labels"} for a new one`);
    else if (typeof c.issue === 'number') { if (!issues.has(c.issue)) errs.push(`${at}: issue #${c.issue} is not in flaky-issues.md`); }
    else if (!isObj(c.issue) || !nonEmpty(c.issue.title) || !nonEmpty(c.issue.body)
      || (c.issue.labels !== undefined && !(Array.isArray(c.issue.labels) && c.issue.labels.every((l) => typeof l === 'string')))) {
      errs.push(`${at}.issue must be an issue number, or {"title", "body", "labels"} with a non-empty title and body`);
    }
  });
  for (const j of jobs) if (!judged.has(j.jobId)) errs.push(`job ${j.jobId} has no entry in "checks" (${j.name})`);
  return errs;
}

const entryOf = (c, j) => ({ key: jobKey(j), jobId: j.jobId, runId: j.runId, name: j.name, test: c.test ?? null, verdict: c.verdict, issue: c.issue, at: j.completedAt, url: j.url });

// The reviewer's verdicts, applied: per job, a real failure stops everything; a flaky test or a test bug is re-run
// (RERUNS per head), or, with the cap spent, a test bug is filed; a job asked about after its re-run passed files its
// flaky tests at once; a flaky environment waits for its first backoff.
// `all` is every job at the head: GitHub refuses a job's re-run while its run is going, or a second one of a run being
// re-run, so such a job waits on the record for the poll to re-run it.
export function record(ci0, checks, jobs, now, all = jobs) {
  const ci = copy(ci0);
  const busy = busyRuns(all);
  const reruns = [];
  const files = [];
  const notes = [];
  for (const j of jobs) {
    const key = jobKey(j);
    const mine = checks.filter((c) => c.job === j.jobId);
    const verdicts = new Set(mine.map((c) => c.verdict));
    const passed = ci.ask[key] === 'rerun-passed';
    ci.judged[done(j)] = true;
    delete ci.ask[key];
    ci.pending = ci.pending.filter((p) => p.key !== key);
    delete ci.env[key];
    if (verdicts.has('real')) continue;
    if (passed) { files.push(...mine.filter((c) => c.verdict === 'flaky-test').map((c) => entryOf(c, j))); continue; }
    if (mine.some((c) => ISSUED.includes(c.verdict))) {
      if ((ci.reruns[key] ?? 0) < RERUNS) {
        ci.pending.push(...mine.filter((c) => ISSUED.includes(c.verdict)).map((c) => entryOf(c, j)));
        if (busy.has(j.runId)) continue;
        busy.add(j.runId);
        ci.reruns[key] = (ci.reruns[key] ?? 0) + 1;
        ci.last[key] = j.attempt;
        reruns.push(j.jobId);
        notes.push(`re-ran ${j.name} (${ci.reruns[key]} of ${RERUNS})`);
      } else files.push(...mine.filter((c) => c.verdict === 'test-bug').map((c) => entryOf(c, j)));
      continue;
    }
    if (verdicts.has('flaky-env')) ci.env[key] = { tries: 0, nextAt: now + ENV_BACKOFF_MIN[0] * MIN, step: j.failedStep ?? null };
  }
  return { ci, reruns, files, notes };
}

const busyRuns = (jobs) => new Set(jobs.filter((j) => j.status !== 'completed').map((j) => j.runId));

// A poll's follow-up on what record left: each pending or backing-off job, on its latest attempt, one re-run per run.
export function followUp(ci0, jobs, now) {
  const ci = copy(ci0);
  const reruns = [];
  const files = [];
  const notes = [];
  const latest = new Map(jobs.map((j) => [jobKey(j), j]));
  const busy = busyRuns(jobs);
  const rerun = (j, key) => { reruns.push(j.jobId); busy.add(j.runId); ci.last[key] = j.attempt; ci.judged[done(j)] = true; };
  const ready = (j, key) => j && j.status === 'completed' && !busy.has(j.runId) && !(ci.last[key] != null && j.attempt <= ci.last[key]);
  for (const key of [...new Set(ci.pending.map((p) => p.key))]) {
    const j = latest.get(key);
    if (!ready(j, key)) continue;
    const mine = ci.pending.filter((p) => p.key === key);
    ci.pending = ci.pending.filter((p) => p.key !== key);
    if (j.conclusion === 'success') {
      // With a test bug among them, the agent judges the whole job again, and record files each entry once then.
      if (mine.some((p) => p.verdict === 'test-bug')) { ci.ask[key] = 'rerun-passed'; notes.push(`${j.name} passed on a re-run: the reviewer is asked again`); }
      else files.push(...mine);
    } else if ((ci.reruns[key] ?? 0) < RERUNS) {
      ci.reruns[key] = (ci.reruns[key] ?? 0) + 1;
      rerun(j, key);
      ci.pending.push(...mine);
      notes.push(`re-ran ${j.name} (${ci.reruns[key]} of ${RERUNS})`);
    } else { // the cap spent; the agent is asked about this attempt even if a refused re-run marked it judged
      files.push(...mine.filter((p) => p.verdict === 'test-bug'));
      if (mine.some((p) => p.verdict === 'flaky-test')) { ci.ask[key] = 'reruns-failed'; delete ci.judged[done(j)]; notes.push(`${j.name} failed both re-runs: the reviewer is asked again`); }
      else ci.judged[done(j)] = true;
    }
  }
  for (const [key, env] of Object.entries(ci.env)) {
    const j = latest.get(key);
    if (!ready(j, key)) continue;
    if (j.conclusion === 'success') { delete ci.env[key]; continue; }
    if ((j.failedStep ?? null) !== env.step) {
      delete ci.env[key];
      ci.ask[key] = 'env-changed';
      notes.push(`${j.name} failed another way after its re-run: the reviewer is asked again`);
      continue;
    }
    ci.judged[done(j)] = true; // the same environment failure: the backoff handles it
    if (now < env.nextAt) continue;
    env.tries += 1;
    env.nextAt = now + ENV_BACKOFF_MIN[Math.min(env.tries, ENV_BACKOFF_MIN.length - 1)] * MIN;
    rerun(j, key);
    notes.push(`flaky environment: re-ran ${j.name} (${env.tries}), next at ${new Date(env.nextAt).toISOString().slice(11, 16)} UTC`);
  }
  return { ci, reruns, files, notes };
}
