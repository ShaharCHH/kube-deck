# Changelog

All notable changes to kube-deck. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.3.0] - 2026-12-22

### Added
- **Pause the AWS and Cluster cards.** A `⏸` / `▶` button in each card header, or `/deck pause|resume aws|cluster`. A paused card is one muted line with a `⏸ paused` chip (the cluster card keeps its prod / non-prod badge, read from the kubeconfig); running cards show `● live`. AWS paused: no `aws sts` checks. Cluster paused: no reach polling and no `oc config view` per prompt, except that reach polling continues while the guard is off (it re-arms on unreachable -> reachable). The guard is never affected. Resuming refreshes at once. Saved per project folder.
- **The guard no longer asks about a cluster that cannot be reached.** Before asking, it makes a fresh 1.5 s TCP connect to the API (`GUARD_REACH_TIMEOUT_MS`). If nothing answers, or the kubeconfig is readable but has no cluster, the command runs and is logged as `unreachable`; the Guard card shows `last: skipped, <name> unreachable`. Still asked: `oc` missing or failing, `HTTPS_PROXY` / `https_proxy` set, and commands that set their own target.
- **Guard off, for this session only.** Panel button or `/guard off` / `/guard on`. On prod or an unlisted cluster the cluster name must be typed (`/guard off <cluster name>` or the Guard card). While off nothing is asked, but redaction and the audit log (`guard-off`) still run, and approve-all is switched off. It turns itself back on, with a toast, when the kubeconfig is switched, the cluster name or API address changes, or an unreachable cluster answers again.

### Changed
- **The guard no longer prompts for text that only mentions a cluster command.** The classifier now reads the command line like a shell: quoted text, comments and heredoc bodies are data, so `git commit -m "fix oc delete"`, `echo "a; oc delete x"` and `cat <<EOF ... EOF` pass silently. Things that do run are still checked, also inside quotes: `$(...)`, backticks, `bash -c '...'`, `eval`, `ssh host '...'`, `bash <<EOF`, `echo "oc delete x" | bash`. Beyond three levels of nesting it assumes the command changes something.
- **The approval question says what the guard matched** (`Matched: oc delete pod`) and offers `Not a cluster command (run it, report it)`. That answer runs the command and logs it as `false-positive`; `node tests/from-audit.mjs` turns those log lines into classifier test cases. The audit log also gets a `matched` field.
- A command in the background (`oc get x & oc delete y`) and `export KUBECONFIG=...; oc ...` are now seen (the second counts as retargeting).
- `helm repo add/update/remove/index`, `helm dependency build/update/list`, `helm package/pull/create` and `helm plugin install/uninstall/update` no longer count as changing the cluster: they only touch local files.

## [0.2.2] - 2026-11-17

### Fixed
- **Auto mode blocked Bash after a pick (#24):** the guard put `export AWS_PROFILE=…; export KUBECONFIG=…; ` in front of every Bash command, even `git`, and Claude Code gives no auto-mode verdict for a command a hook changed. Picks now reach the shell through a per-session env file (`~/.kube-deck/env/<session id>.env`) that a new `SessionStart` hook hands to Claude Code via `$CLAUDE_ENV_FILE`, so commands run as written and allow rules keep matching. Without that file the old prefix is the fallback.

## [0.2.1] - 2026-11-09

### Changed
- **Todo card:** the `▰▱` progress bar is gone; the header shows only `done/total`. The bar had one block per todo, so a long list ran past the card border.

### Fixed
- Todo lists split across two `$.store` files when kube-deck is loaded from two sources (inline and marketplace): the panel and `todo list` now warn when more than one `kube-deck_*` store exists (#19). The lists are not merged.

## [0.2.0] - 2026-11-02

### Added
- **Log in anyway for an untrusted certificate:** after a login fails on the cluster's certificate, the cluster card offers a separate `Log in anyway (skip certificate check)` button. It is never on the default path.
- **API reachability** on the cluster card: `reachable` / `UNREACHABLE` from a TCP connect to the kubeconfig's server address, with a hint when it points at this machine (a tunnel that ended). Optional `WATCH_PORTS` in `hooks/config.js` for extra addresses.
- **Add a kubeconfig by path** in the cluster card: checked, copied into `~/.kube` with mode 600, selected.
- **SSO login for plain Kubernetes** (OIDC through the `kubectl oidc-login` plugin): issuer URL and client id in the cluster card, written into a kubeconfig of its own. Needs `kubectl`, the plugin and Kubernetes 1.28+.
- **Token and user + password cluster logins** next to the browser one (`log in with` picker). Typed values live only in memory, are replaced by `***` in error messages and are emptied after a successful login. The panel cannot hide typed text; see the README.
- **Collapsible cards:** press a card's title (`▼` / `▶`) to fold it down to its header. Folds are not remembered across a plugin reload.
- **Load button** on every open to-do (not on finished ones): `↵ load` puts the task's text in the prompt box (replacing the draft) so you can edit and send it.

### Changed
- README, under Limits: the guard is only on while kube-deck is loaded, and a suggested Claude Code `ask` rule for `oc delete` / `kubectl delete` backs it up. No code change.
- Documented, and checked against Claude Code 2.1.310 (2026-10-25, fake `oc`, no cluster): when another mod crashes the shared hooks worker mid-command, only that mod is unloaded and the guard's `.catch` denies the command that was running ("The kube-deck guard failed … this command was not run"). The unload of every non-built-in mod after 3 unattributed crashes comes from the Claude Code docs and was not reproduced.

### Fixed
- Stacked inputs and buttons (cluster login, AWS SSO setup) no longer touch; the to-do card no longer has a separate `+ Add` button next to the input; the input's own `add` label (Enter) is the only Add.

## [0.1.0] - 2026-10-20

First public release.

### Added
- **Guard.** Cluster-changing `oc` / `kubectl` / `helm` / `argocd` commands ask first on prod. Reads pass; unknown verbs count as changes; commands that set their own target (`--context`, `--kubeconfig`, `--server`, `KUBECONFIG=`) are asked even on non-prod. It looks inside loops and `if`s, `$(…)` and backticks, `find -exec`, `eval`, `bash -c`, `ssh host oc …` and wrappers such as `sudo`, `timeout` and `xargs`. `oc login`, `oc logout` and `oc project <name>` count as changes.
- **Non-prod by name only.** A cluster is trusted as non-prod only if its kubeconfig file name, cluster name or API host matches `NONPROD_PATTERNS`; anything else is `UNLISTED` and asked like prod. `PROD_PATTERNS` always wins.
- **Approve-all** (button, `/approve-all`, or from the dialog) that switches itself off after 15 minutes and is never persisted.
- **Secret redaction** of cluster command output (Secret `data` / `stringData`, `last-applied-configuration`, token commands, reshaped secret reads).
- **Audit log** at `~/.kube-deck/audit.jsonl` (private files), with secrets typed into commands masked in the log and the panel: flags such as `--token` / `--password`, `oc login -p`, `--from-literal`, `helm --set …password=`, credential-looking `NAME=value` assignments, bearer headers, URL credentials and common token formats.
- **Side panel** (`/deck`) with cluster, AWS, guard, to-do, done and recent-commands cards.
- **Switching.** `profile` and `kubeconfig` dropdowns. A pick reaches the commands Claude runs, is kept across a plugin reload, and switching kubeconfig re-judges prod and switches approve-all off.
- **Logins.** Browser login to a cluster (`oc login --web`, `/kube-login`) into its own kubeconfig file; AWS SSO login from the panel (`/aws-login`); adding an AWS profile from an SSO start URL with an account / role picker (`/aws-sso-login`).
- **To-do list** per repo, which Claude can add to on its own through the `mcp__kube-deck__todo` tool.
- MIT license, a marketplace file for `/plugin install kube-deck --marketplace ShaharCHH/kube-deck`, and tests for the classifier, the redaction and the engine hooks.

[Unreleased]: https://github.com/ShaharCHH/kube-deck/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/ShaharCHH/kube-deck/compare/v0.2.2...v0.3.0
[0.2.2]: https://github.com/ShaharCHH/kube-deck/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/ShaharCHH/kube-deck/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/ShaharCHH/kube-deck/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/ShaharCHH/kube-deck/releases/tag/v0.1.0
