# PR Reviews: notes for agents

A CloudCLI plugin, a tab named "PR Reviews". It watches the GitHub repos its user lists. For each
open PR that is new or has changed, it has a Claude agent review it in a CloudCLI session and
leaves the result as a pending review under the user's account. On the user's own PRs, an
assigned fixer session can work through the comments in a loop. The README is for users and
describes the behaviour in full. This file is for an agent changing the code.

## Files

| File | What it is |
|---|---|
| `manifest.json` | The plugin manifest. `name` stays `pr-review`: the host keys the tab, its RPC and its badge on it. |
| `server.mjs` | The backend under CloudCLI's plugin host: poller, run queue, RPC routes, settings, setup, freeze, put-away. |
| `index.js` | The tab (shadow DOM, no framework). It talks only to the server's RPC through `host.rpc`. |
| `logic.mjs` | Pure decisions: what to watch, when to run, marks, the draft's mutations. No imports. |
| `io.mjs` | Every side effect: `gh`, git, the Agent API, CloudCLI's session database, files. Node built-ins only. |
| `fix.mjs`, `loop.mjs` | The fix loop's rules and its local draft. Pure. |
| `handoff.mjs` | The CLI the fixer runs to hand off a round. It writes to the inbox. |
| `compat.mjs` | Reads records written under the old field names. The one place that knows them. |
| `review-prompt.md` | The review prompt, filled with `{{NAME}}`, `{{SKILLS}}`, `{{CONTEXT}}` and the rest. |
| `check.mjs` | Every check: offline by default, `--dom` for the tab, `--live` for read-only real calls. |
| `docs/specs/`, `docs/plans/` | The design for each feature, and the plan it was built from. History: they keep the names of their time. |

## Where state lives

- `~/.config/cloudcli/pr-review.json`: the config. Mode 600, because it holds the CloudCLI API key.
  The tab's setup view creates it, and Settings edits it. `normalizeConfig` reads old keys
  (`requiredSkills`).
- `~/.local/share/cloudcli-pr-review/`:
  - `state.json`, one entry per PR;
  - `prs/<owner>__<repo>/<N>/`, the record of each PR (posted.json, answer.json, the brief, the summary, hand-offs, loop files);
  - `inbox/`, the fixer's hand-offs;
  - `run.lock`.
- `~/.cache/cloudcli-pr-review/repos/`: the plugin's own shallow copies of context repos. The agent reads them, and never edits them.
- Worktrees: `<clone>.pr-review.<N>`, beside the user's clone. The kit's sidebar patch (31) finds
  review sessions by that `.pr-review.<N>` suffix. It is a contract with the kit: do not change it.

## How it runs

- The host starts `server.mjs` when the plugin is on. It polls every `pollMinutes`, runs one
  review at a time, and serves the RPC routes (`handle()` lists them). A refusal is a 200 with
  `error`, because the host keeps only the status of a non-2xx.
- A review is one or more turns in a CloudCLI session through the Agent API (`cloudcliUrl`,
  `apiKey`). A trusted author's PR runs in auto mode, and any other PR runs read-only. The agent's
  answer is a JSON block. The plugin checks it, scans it for secrets, and writes it to GitHub as a
  pending review.
- `node server.mjs --once <owner/repo#N>` runs one review from a shell. It takes the same lock.
- The tab re-reads `/status` every 30 s. The host asks `/badge` once a minute for the red count.

## Rules that keep users safe

- Never print, log or send the API key, in a check, a commit or a message. The tab may set it but
  never reads it back: `settingsJson` and `setupJson` must not carry it.
- Keep the config file mode 600 on every write (`writeJsonAtomic(file, …, 0o600)`).
- Never write to GitHub from a check. `check.mjs` uses a fake io. `--live` is read-only.
- Never run the server, `--once` or the Agent API against a real user's state. That means their
  `~/.local/share/cloudcli-pr-review`, their config and their CloudCLI.
- The marks on posted comments must keep matching the ones already on GitHub (`MARK` in
  `logic.mjs`). The plugin finds its own comments by them, so a new wording must still match the old ones.
- The state files are read with old field names too, through `compat.mjs`. A rename adds a mapping
  there and a test that an old record still reads.
- The repo is public: no hostnames, user names, emails, secrets or internal names in code,
  tests, docs or commits. Test fixtures use `pat`/`Pat` and `Acme/…` or `O/r`.

## How a change is loaded

The user toggles the plugin off and on in CloudCLI's Settings > Plugins. That restarts the
plugin's server and reloads the tab. Never restart CloudCLI itself for a plugin change. A
change to `index.js` alone needs only a tab reload.

## The CloudCLI patches it uses

They come from https://github.com/liran-funaro/cloudcli-kit (its README, "How the patching
works"). The plugin runs without them, with less:

- **28, auto mode in the Agent API.** Without it, a trusted PR waits and the fix loop cannot start.
- **29, session archive, move and remove.** Without it, merged and closed PRs keep their sessions and worktrees.
- **30, the tab badge.** Without it, only the blue dots in the tab show what needs the user.
- **31, the sidebar's Reviews tab.** Without it, review sessions sit in the ordinary list.

The plugin learns that one is there only by using it (`PATCHES` in `server.mjs`). It never reads
CloudCLI's files to look for them.

## Skills and pointers

- `.claude/skills/checking`: how to prove a change, and what a check must never do.
- `.claude/skills/committing`: commit messages, sign-off, and the privacy scan before a push.
- `README.md`: the behaviour, the config keys and the checks.
- `docs/specs/`: why each feature is as it is.
