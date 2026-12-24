---
name: committing
description: Use when committing or pushing in the cloudcli-pr-review repo, or writing or fixing one of its commit messages.
---

# Commits in cloudcli-pr-review

Commits go onto `main`, and `origin` is a **public** repo. The commit message is the record of
the change, and every push publishes it.

## The subject: `<area>: <what is true now>`

- **Area** is the plugin's part, lowercase: `review`, `fix loop`, `tab`, `settings`, `setup`,
  `context`, `repos`, `names`, `docs`, or another one that `git log --oneline -30` already uses.
- **The phrase states the behaviour the change leaves behind**, not the act of changing it.
  Write `tab: a frozen PR shows no blue dot`, not `fix dot on frozen PRs`.
- Use no trailing period, keep it to about 72 characters, and add no `(#N)`.

## The body

Write plain prose paragraphs, wrapped at 72 columns, with no headers. They say what was wrong
or missing, and what is true now. The body's last sentence names the check that proves it
(`node check.mjs (243 ok) and its --dom run pass.`). A docs-only or one-line change can be the
subject alone.

One feature is one commit: the code, its tests and its README text together.

## Commit

```bash
git add <the files, by name>          # never -A: local state and stray edits stay out
git commit -s -F /tmp/commit-msg.txt  # -s adds the DCO line; -F keeps the body as written
```

- **Sign-off only.** Add no `Co-Authored-By` trailer for an AI and no "Generated with" line. The
  commit carries just the `Signed-off-by:` that `-s` adds.

## Push

Push only when the user asked for it. Before every push, scan what goes out:

```bash
git diff origin/main..HEAD | grep -n -i -E 'hostname-or-domain-you-use|/home/|@[a-z0-9-]+\.(com|org|net)|ghp_|gho_|sk-|apiKey"?: *"[^"]'
```

Replace the first pattern with the user's own hostnames and internal names. Ask them if you
don't know these. Expect no hits, except the fake test tokens in `check.mjs`. A hit means
fix it and amend before the push, because a public push can't be taken back quietly.
