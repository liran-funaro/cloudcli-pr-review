---
name: checking
description: Use when changing any code in cloudcli-pr-review, before calling a change done, or when a check fails or hangs.
---

# Proving a change in cloudcli-pr-review

## The checks

```bash
node check.mjs                                        # offline: every unit and fake-world test
node check.mjs --dom /tmp/jsdom-check/node_modules/jsdom   # the tab, rendered in jsdom
node check.mjs --live                                 # also read-only calls to GitHub, git and the session database
```

- `node check.mjs` must exit 0. Exit 13 means a test hung: a promise never settled. Look for an
  awaited fake that never answers, or a run that `S.settled()` waits on forever.
- The DOM check needs jsdom 26.1.0, installed **outside** the repo, so the repo keeps no
  `node_modules`:

  ```bash
  npm i --prefix /tmp/jsdom-check jsdom@26.1.0
  ```

  It prints `ok tab render` and exits 0.
- `--live` only reads: `gh api` GETs, `git` reads and SQLite reads. Run it when you changed `io.mjs`.

Run both of the first two before every commit.

## Write the test first

1. Write the test that names the behaviour, and run it. Watch it fail for the right reason: the
   feature is missing, not a typo in the test.
2. Make it pass with the smallest change.
3. Run the whole of `node check.mjs` and the DOM check, not just the one test.

Server tests use `world()` in `check.mjs`. It gives temp paths, a fake io with the same function
names as `io.mjs`, and a log of every io call in `w.calls`. Tab tests use the fake `host.rpc` in
the `--dom` block.

## Break the fix on purpose

A test you never saw catch the bug proves nothing. Once it passes:

```bash
cp server.mjs /tmp/server.bak         # a backup first
# undo the fix by hand, or with sed
node check.mjs | grep '^not ok'       # the new test must fail
cp /tmp/server.bak server.mjs         # restore, then run the checks again
```

## What a check must never do

- Print, log or send the API key, or leave a copy of a real config in /tmp.
- Write to GitHub. The fake io is for that, and `--live` is read-only.
- Run the server, `--once` or the Agent API against a real user's state: their
  `~/.local/share/cloudcli-pr-review`, their `~/.config/cloudcli/pr-review.json` or their CloudCLI.
- Restart CloudCLI. A plugin change loads when the user toggles the plugin in Settings > Plugins.
- Use real names, hostnames or repos in fixtures. Use `pat`/`Pat`, and `Acme/…` or `O/r`.
