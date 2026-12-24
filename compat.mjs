// The one place that reads the field names the plugin used before it was general: records written by an
// older version (posted.json, loop.json, state entries, a fixer's hand-off) read as the new names.
// Each keeps the new key when both are there, and drops the old one.
const rename = (o, from, to) => {
  if (!o || typeof o !== 'object' || !(from in o)) return o;
  const { [from]: old, ...rest } = o;
  return to in rest ? rest : { ...rest, [to]: old };
};
const each = (m, f) => m && Object.fromEntries(Object.entries(m).map(([k, v]) => [k, f(v)]));

export const upgradePosted = (p) => p && { ...p, ...(p.comments && { comments: p.comments.map((c) => rename(c, 'liran', 'user')) }) };
export const upgradeLoop = (l) => l && { ...l,
  ...(l.replies && { replies: each(l.replies, (r) => rename(r, 'fromLiran', 'fromUser')) }),
  ...(l.written && { written: each(l.written, (w) => rename(w, 'fromLiran', 'fromUser')) }) };
export const upgradeEntry = (e) => rename(e, 'lastRunLiranChanges', 'lastRunUserChanges');
export const upgradeHandoff = (h) => h && Object.fromEntries(Object.entries(h).map(([k, v]) =>
  [k, Array.isArray(v) ? v.map((x) => rename(x, 'fromLiran', 'fromUser')) : v]));
