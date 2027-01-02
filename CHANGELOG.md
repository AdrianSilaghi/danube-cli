# Changelog

## Unreleased

### New

- Delete recovery for VPS and databases, where the platform has it on for your project: `vps rm` and `database rm` delete, but nothing is erased for 72 hours. `rm` prints the date, `ls` and `get` show it, and `vps restore` or `database restore` takes the delete back. A restored one is not started, and the waiting time is then billed.
- `vps rm --permanent` and `database rm --permanent` erase at once, also for one that is already deleted. A script that deletes and recreates under the same name needs it.
- `--json` answers `{"status": "scheduled", "id", "delete_after"}` for a delete that is waiting. Without recovery, `rm` answers as before.

## 1.14.0

### New

- `danube firewalls` lists, shows, creates, updates, deletes and deploys firewalls, and attaches them to or detaches them from a VPS, cache, database, queue or Rapids container. Rules are given as JSON with `--rules`; an update that drops a rule asks first.
- `danube ssh-keys` lists, shows, adds and deletes your SSH keys. Only a one-line public key is sent: a private key, in any format, is refused before that.
- `danube kubernetes` (`k8s`) lists, shows, creates and deletes clusters, and scales, adds and removes node pools (scaling down asks first). The kubeconfig is downloaded in the web console.
- `danube volumes` lists, shows, creates, resizes and deletes the block volumes of your VPS instances.
- `danube networks` (`private-networks`) lists, shows, creates and deletes private networks, and attaches and detaches VPS instances.
- Delete protection for VPS, databases and buckets: `create --delete-protection`, and `delete-protection <name-or-id> on|off`. `get` shows it. On a server without the feature, `create` warns that it is not on and `delete-protection` changes nothing.
- `danube auth --expires-in-days <days>` makes the token it creates stop working after that many days. Without it the token does not expire, as before.

### Changed

- Costs are read from `monthly_cost`, and from `monthly_cost_dollars` when a server does not send it.
- Prices are printed in the `currency` of the answer, euros when it names none.
- Every command that changes or destroys something (`update`, `start`, `stop`, `reboot`, `dns enable`, `rapids deploy`, `rm`, `vps reinstall` and the like) takes an exact name or full id: the beginning of an id no longer matches. Commands that only read still accept it.
- `registry repos rm` and `rm-tag` no longer match just the end of a path: `rm web` does not delete `acme/staging/web`. Give the whole path, or the path without the project (`staging/web`).
- A `--json` answer can carry `meta.warnings`, for example when `--delete-protection` could not be applied.

## 1.13.0

### Changed

- `danube auth` now asks for a code shown in your browser. Earlier versions can no longer sign in this way: upgrade, or use `danube login`.
- `danube auth` needs a terminal. In scripts and CI, use `DANUBE_TOKEN` or `danube login --token`.

## 1.12.1

### Fixed

- The "resume with --cursor" hint of `logs` now repeats `--since` and the filters you gave. A cursor on its own only reaches the last 30 minutes.

## 1.12.0

Includes what was prepared as 1.11.4, which was never tagged or published.

### New

- `danube database ca-certificate <name-or-id>` downloads the public CA certificate of a PostgreSQL database.
- `danube database tls` shows TLS state and stages, activates, cancels or rolls back a database CA (`status`, `ca-stage`, `ca-activate`, `ca-cancel`, `ca-rollback`).

### Fixed

- `danube logout` no longer leaves the token readable under the other name of a hard-linked `config.json`, and `project select` no longer writes a token back after a logout during its prompt.
- The CLI creates `~/.danube` with mode 0700. An existing folder keeps its mode.
- `danube registry repos rm` and `rm-tag` no longer claim that nothing was removed when a delete is refused.
- The help of `logs` now says how far `--since` reaches (10 days) and how many entries `--limit` takes (500), and `diagnose` says how far back it can read logs. The API already refused more.
