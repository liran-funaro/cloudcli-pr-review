// The screen: a held first-time author's PR, judged genuine or junk by a cheap one-off model call before
// any review. Pure: the packet the model reads, the parse of its answer, and when a PR is due one.
import crypto from 'node:crypto';
import * as L from './logic.mjs';
import { fenced } from './checks.mjs';

export const DIFF_CAP = 20000;
export const BODY_CAP = 10000;
export const FILES_CAP = 300;
const HOUR = 3600000;
// The wait after the n-th failure in a row on the same PR state: 1, 2, 4 hours..., at most a day.
export const failWait = (n) => Math.min(2 ** (Math.max(1, n) - 1), 24) * HOUR;
const VERDICTS = ['genuine', 'junk'];

// The PR's title and description, as the screen saw them: a junk verdict holds until they change.
export const textHash = ({ title, body }) => crypto.createHash('sha256').update(`${title}\n\0${body ?? ''}`).digest('hex').slice(0, 16);

// A junk verdict still stands: the same head, title and description.
export const current = (screen, pr) => screen?.verdict === 'junk' && screen.head === pr.headSha && screen.textHash === textHash(pr);

// The same failure again on the same PR state (a parse failure, a deleted account) waits out its backoff.
const backingOff = (screen, pr, now) => screen?.verdict === 'failed' && screen.head === pr.headSha && screen.textHash === textHash(pr)
  && now < screen.at + failWait(screen.fails ?? 1);

// Screened only when on, never reviewed before (a PR blocked later stays the user's call), and not already settled.
export const due = (e, pr, cfg, now) => !!cfg.screenModel && !e.lastReviewedSha && e.screen?.verdict !== 'genuine' && !current(e.screen, pr)
  && !backingOff(e.screen, pr, now);

// The author gate, less a genuine verdict: that covers this PR only.
export const held = (pr, cfg, me, e) => L.authorBlocked(pr, cfg, me) && e?.screen?.verdict !== 'genuine';

export const detail = (screen, pr) => (screen?.verdict === 'junk' ? `held: looks like spam: ${screen.why}`
  : screen?.verdict === 'failed' ? `held: screen failed: ${screen.why}`.slice(0, 200) : L.blockedDetail(pr));

// What the model reads. Every field the author wrote is fenced as data; the description, file list and diff are capped.
// `now` gives the account's age: the model does not know today's date.
export function packet({ repo, repoDescription, pr, files, user, orgs, now }) {
  const days = Math.max(0, Math.floor((now - user.createdAt) / 864e5));
  let diff = files.map((f) => (f.patch ? `--- ${f.path}\n${f.patch}` : '')).filter(Boolean).join('\n');
  const cut = diff.length > DIFF_CAP;
  if (cut) diff = diff.slice(0, DIFF_CAP);
  const body = String(pr.body || '(none)');
  const shown = files.slice(0, FILES_CAP);
  return [
    `## The repository\n${repo}: ${fenced(repoDescription || '(no description)')}`,
    `## The PR\n#${pr.number} by ${pr.author} (${pr.association})\nTitle: ${fenced(pr.title)}\nDescription${body.length > BODY_CAP ? ` (description cut at ${BODY_CAP} characters)` : ''}: ${fenced(body.slice(0, BODY_CAP))}`,
    `## The author\nLogin: ${fenced(user.login)}\nAccount type: ${user.type}\nAccount created: ${new Date(user.createdAt).toISOString().slice(0, 10)} (${days} day${days === 1 ? '' : 's'} old)\n`
      + `Public repos: ${user.publicRepos}\nFollowers: ${user.followers}\nBio: ${fenced(user.bio || '(none)')}`,
    `## The author's public organizations\n${orgs.length ? orgs.map((o) => fenced(o)).join('\n') : '(none shown)'}`,
    `## Files changed (${files.length})\n${shown.map((f) => `${fenced(f.path)} +${f.additions} -${f.deletions}`).join('\n')}`
      + (files.length > shown.length ? `\n(and ${files.length - shown.length} more files)` : ''),
    `## The diff${cut ? ` (diff cut at ${DIFF_CAP} characters)` : ''}\n${diff ? fenced(diff, 'diff') : '(no text diff: GitHub sends none for binary or very large files; the file list above is what changed)'}`,
  ].join('\n\n');
}

// One JSON line, exactly `verdict` and `why`, nothing around it but whitespace. Anything else is no verdict.
export function parseVerdict(text) {
  let v;
  try { v = JSON.parse(String(text ?? '').trim()); } catch { return null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const keys = Object.keys(v).sort();
  if (keys.length !== 2 || keys[0] !== 'verdict' || keys[1] !== 'why') return null;
  if (!VERDICTS.includes(v.verdict) || typeof v.why !== 'string' || !v.why.trim() || v.why.length > 300) return null;
  return { verdict: v.verdict, why: v.why.trim() };
}
