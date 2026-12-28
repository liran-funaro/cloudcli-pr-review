// Failed checks: the decisions behind the reviewer's triage of a PR's failed CI jobs.
// No imports; the backend feeds these functions and acts on the answers (see server.mjs, ciPoll and actOnChecks).

// ---- Logs and the issue list the agent is shown

export const LOG_LINES = 150;
export const LOG_BYTES = 16000;

// The tail of a job's log, without colours or the timestamp GitHub puts on every line.
export function trimLog(text) {
  const lines = String(text ?? '').replace(/\x1b\[[0-9;]*m/g, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, '').split('\n');
  return lines.slice(-LOG_LINES).join('\n').slice(-LOG_BYTES);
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
export function withCounter(body, line, kind) {
  const text = String(body ?? '');
  const old = BLOCK.exec(text)?.[0] ?? '';
  const lines = [...old.split('\n').filter((l) => l.startsWith('- ')), line];
  const n = lines.length;
  const block = [COUNT_OPEN, '<sub>🤖 AI-generated</sub>', '',
    `**Seen ${kind === 'test-bug' ? 'failing' : 'flaking'}: ${n} time${n === 1 ? '' : 's'}** (counted by the PR review plugin)`, ...lines, COUNT_CLOSE].join('\n');
  return old ? text.replace(old, () => block) : `${text.trimEnd()}\n\n${block}`;
}
