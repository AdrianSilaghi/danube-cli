# @danubedata/cli

Manage [DanubeData](https://danubedata.ro) infrastructure from the terminal.

## Installation

```bash
npm install -g @danubedata/cli
```

Requires Node.js 18 or later.

Pull requests are validated by the repository's Jenkins CI pipeline before
merge.

## Quick Start

```bash
# Authenticate via browser: run this on its own, then paste the code it asks for
danube auth
```

```bash
# List your VPS instances
danube vps ls

# List your storage buckets
danube storage buckets ls

# Deploy a static site
danube pages link
danube pages deploy
```

## Authentication

### Browser Auth (recommended)

```bash
danube auth
```

Opens your browser to log in and authorize the CLI. The browser then shows a one-time code: paste it into the terminal to finish. The code works once, for 5 minutes; do not share it. `danube auth` needs a terminal to paste into, so in scripts and CI use `DANUBE_TOKEN` or `danube login --token`.

The token does not expire unless you ask: `danube auth --expires-in-days 90` (1 to 3650). Once it has expired, run `danube auth` again.

### Token Auth

```bash
danube login                    # Interactive prompt
danube login --token <token>    # Pass token directly
```

### CI/CD

```bash
export DANUBE_TOKEN=your-token
export DANUBE_SITE_ID=01a0d8fa-35fa-709d-b9d1-319c28ba28fa   # "siteId" in .danube/project.json
export DANUBE_TEAM_ID=4                                       # "teamId" in .danube/project.json
danube pages deploy --dir dist
```

`danube pages link` prints both values after linking.

## Scripting & JSON mode

Pass `--json` (any position) for machine-readable output. In JSON mode the CLI never prompts:
missing required flags fail with `missing_required_flag` (exit 2) and destructive commands require
`--force`/`--yes` or fail with `confirmation_required` (exit 5). List commands return the complete
collection (all pages).

Commands that change or destroy something (`update`, `start`, `stop`, `dns enable`, `rm`, `vps reinstall`
and the like) take an exact name or the full id, never the beginning of an id. Most commands that only read
also accept the beginning of an id.

**Every `--json` invocation emits one envelope, on stdout, success or failure:**

```json
{"success": true, "data": {...}, "error": null, "meta": {}}
{"success": false, "data": null, "error": {"code": "not_found", "message": "..."}, "meta": {}}
```

Check `success`; read `data`. Lists carry `meta.count`. Something that succeeded with a catch says so in
`meta.warnings` (a list of strings). Errors are in the envelope on **stdout**
rather than as bare JSON on stderr, so a caller capturing only stdout no longer gets an empty
string on failure and has to infer the reason from the exit code.

### Selecting a project

`--project <id>` (any position) scopes a single invocation, and is inherited by
every command:

```bash
danube --project 42 rapids get my-api --json
danube project select --project 42          # persists the default, no prompt
```

`project select` saves into the config file `danube login` wrote. A token that
only comes from `DANUBE_TOKEN` is never written to disk, so with no config file
it fails and tells you to use `DANUBE_TEAM_ID` or `--project` instead.

Precedence is explicit flag, then `DANUBE_TEAM_ID`, then the saved selection,
then the account default. A flag applies to **one invocation** and never
mutates saved config, so a script iterating over projects leaves nothing behind
for the next process. `--team` is accepted as an alias; supplying both with
different values is a usage error rather than a silent preference.

A token made for **This project only** (the console's default) works in that
project and is refused in every other. `danube login` selects that project for
you, `danube whoami` says where the token works, `danube project ls` marks the
projects it cannot be used in, and `danube project select` refuses one of them
rather than leave every later command failing with a 403. Listing and selecting
projects ask without naming a project first, so a stale selection cannot block
fixing it.

### Structured API failures

In JSON mode an API failure keeps its existing `{"code":"api_error",...}` shape
and adds a `cause` object carrying the backend's failure code, the resource it
concerns, and whether a retry can help:

```json
{"code":"api_error","status":503,"message":"...",
 "cause":{"code":"serverless.image_pull_auth","retryable":false,
          "resource":{"kind":"Revision","name":"my-api-00007"}}}
```

Check `cause.retryable` before retrying — a rejected registry credential will
never clear on its own.

### Agent workflow

The deploy path, each step answering before the next can waste time on it:

```bash
danube registry verify-push safi4/danube-todo --json      # may I push here?
danube rapids preflight --image cr.danubedata.ro/safi4/danube-todo:v1.0.0 --json
danube rapids apply --name danube-todo --image ... --wait --idempotency-key "$KEY" --json
danube rapids probe danube-todo --path /healthz --cold --warm-requests 5 --json
danube rapids diagnose danube-todo --json                 # only if something looks wrong
```

`preflight` resolves the digest and the image's architectures and reports whether a pull can
succeed at all — a missing tag or an arm64-only image otherwise surfaces as a revision stuck in
`ContainerMissing` minutes later, naming neither. `can_pull: null` means the image lives in a
registry DanubeData cannot read; that is *unknown*, not a failure, and does not exit non-zero.

### Pushing images: `registry login` and `registry verify-push`

```bash
danube registry login                                  # creates a push+pull key, signs Docker in with it
danube registry login --scope pull --expires-in 90d --name ci-readonly
danube registry verify-push gym-occupancy              # project check + the login Docker will actually use
```

`registry login` creates a registry access key (`POST /api/v1/registry/access-keys`, project owner
only, `registry:credentials`) and hands its token to `docker login <registry> --password-stdin`. The token
travels on Docker's standard input only: it is never an argument, never printed, never written by
the CLI. Docker keeps it in its own credential store, so it cannot be shown again; each run makes a
new key (`--name` defaults to this machine and the time). A key from `login` expires after 90 days
unless you pass `--expires-in` or `--expires-at`. Run `danube registry login` again to renew: once Docker is
signed in with the new key, it revokes the key the previous `login` made for the same Docker config
directory (`DOCKER_CONFIG` or `~/.docker`) and registry. The CLI remembers that key's id, and the project
it belongs to, in `~/.danube/registry-logins.json` (private to you, ids only, never a token), and revokes
only ids it recorded itself, in their own project, whatever the key is named (a Docker config directory is
the same one however it is spelled: relative paths and symlinks are resolved, and the file is replaced
atomically; logins into one Docker config take a lock file, so two at once cannot revoke each other's
key, and one that cannot get the lock skips the renewal and says so): other keys, other machines'
keys and keys made with `keys create` are never touched. A revoke that fails is a warning (and is tried
again at the next login); a recorded key that is not found in the current project, with no project
recorded, is reported as `previous_key_revoked: null` (it may live in another project) and dropped; `--json` reports `previous_key_revoked` (`true`, `false` or `null` for none
recorded), `previous_key_message` and `key_recorded`. For CI, create a key with an expiry
(`registry keys create`) rather than using `login`. It takes the same `--scope`,
`--expires-in` (`90m`, `24h`, `30d`) and `--expires-at` as `registry keys create`, and creates the key
the same way. A `404` means the platform is too old for the key API, a `403` that the token is not
the owner's or lacks `registry:credentials`. `login` checks that `docker` runs before it
creates the key, and stops a `docker login` that has not finished after two minutes. If `docker login` fails after the key exists, the CLI
revokes the key again (and names it for `registry keys rm` if that fails too). Docker's own warnings
(for instance that it stores the login unencrypted) are passed through.

`registry verify-push` answers for the project, then checks what `docker push` will present: it
reads Docker's login for the registry (`~/.docker/config.json` or `$DOCKER_CONFIG`: `auths`,
`credHelpers`, `credsStore` through `docker-credential-<helper>`), asks the registry's token realm
for `repository:<path>:push,pull` over https, and reports whether the granted `access` includes
`push`. `--json` adds `data.docker` (`status`: `push`, `pull_only`, `no_access`, `no_credentials`,
`rejected` or `unknown`; `can_push`; `actions`; `message`). A Docker login that exists and cannot push
(`pull_only`, `no_access`, `rejected`) exits 1 and carries an `error` in the envelope
(`registry.docker_<status>`). No login at all (`no_credentials`) is a warning, and so is `unknown` (no
network, an unreadable credential helper): exit 0, so a pipeline can check before it logs in.

### Operations

Create, deploy and redeploy return before the work is done, so they hand back an operation:

```bash
danube operations wait <operation-id> --timeout 30m --json
danube operations inspect <operation-id> --json
```

**`terminal` is the stop condition.** Do not infer it from `state`: a state you do not recognise
must be treated as still running. `wait` honours the server's `poll_after_ms`, and reports a
timeout as `operation.wait_timeout` — the operation has not failed, it has not finished. The id of
the resource works as well as the operation id, because for the first seconds after a create the
operation row does not exist yet.

`probe` reaches the URL from outside the platform and reports DNS, TLS (issuer and days to
expiry), status, upstream service time, and warm-vs-first latency. A plain-HTTP URL reports
`tls.negotiated: null` — **not** a TLS failure: internal Knative URLs are HTTP by design and
public TLS terminates at the edge proxy. `cold_start_likely` is an inference from the warm
median, and is `null` without `--warm-requests`, because nothing can force a scale-to-zero first.

### Freshness

`stale` on a status is narrower than "this data is old": it is true only when an **in-flight**
operation has gone unconfirmed for 15 minutes. A settled state never goes stale, so `stale: false`
alongside an old `observed_at` is correct — an error established an hour ago is still an error.

### Unknown commands

A command that does not exist exits **2** and names the alternatives, at any
depth and whether or not `--help` follows it:

```json
{"code":"unknown_command","message":"unknown command 'probe' for 'danube rapids'",
 "command":"probe","parent":"rapids","known_commands":["apply","create",...],
 "retryable":false}
```

Probing for a command is therefore safe: `danube rapids probe --help` reports
the command as missing rather than printing the parent's help and exiting 0.

### Exit codes

| Code | Meaning |
|------|---------|
| 0 | Success |
| 1 | Generic or API error, **or a diagnose that found a fatal problem**, or `rapids run --wait`: the run failed with no exit code (or one outside 1–255) |
| 1–255 | `rapids run --wait` / `runs logs --follow`: the run failed — this is the run's own `exit_code`, passed straight through |
| 2 | Missing required flag (non-interactive), or a usage error such as an unknown command, a conflicting selector, or a non-integer project id |
| 3 | Not authenticated |
| 4 | Resource not found |
| 5 | Confirmation required (add `--force`) |
| 8 | Bucket metrics stale or unavailable |
| 75 | `rapids run --wait` / `runs logs --follow`: the CLIENT gave up waiting before the run reached a terminal state — the run itself has not failed. `storage policy set\|grant --wait`: the CLIENT gave up waiting while the change was still being applied — the change was accepted and has not failed |
| 124 | `rapids run --wait` / `runs logs --follow`: the run itself timed out server-side (`status: "timed_out"`) |
| 130 | Cancelled (Ctrl+C), or `rapids run --wait`: the run was cancelled |

`diagnose` commands follow the platform contract: `success` in the `--json`
envelope reports the **call**, not the verdict. A diagnosis that ran correctly
and found a fatal problem is `success: true` with **exit code 1** — branch on
the exit code, or on `findings[].severity`, never on `success`.

> **Changed in 1.0.** `rapids diagnose --json` previously reported
> `success: false` when it found a fatal problem, so a working diagnosis looked
> like a failed command and disagreed with `preflight`. If you branch on
> `success`, switch to the exit code.

> **Behaviour changes in 1.10.**
> - An invalid `--env` argument (on `create`, `update`, `apply` or `run`) is a usage error: exit 2 and a
>   `usage_error` envelope under `--json`, where it was exit 1. A bare `--env KEY` now means "read `KEY`
>   from my environment" and fails when it is unset.
> - `registry verify-push` also checks the login Docker will present and exits 1 when that login exists
>   and cannot push (the `--json` envelope then carries an `error` and `success: false`). Having no
>   Docker login at all, or not being able to check, is a warning and still exits 0.
> - `rapids update` without `--wait` no longer prints "Updated": it says the update was accepted and
>   which generation is rolling out, and with `--wait` it checks the container even when nothing changed.
> - `rapids apply --wait` on a no-op now checks the container settled (it used to return at once), so it
>   exits 1 if an earlier rollout failed. `apply` reads every page of your containers to find the one it
>   is named for.


## Commands

`show` and `delete` remain accepted aliases of `get` and `rm` everywhere.

### General

| Command | Description |
|---|---|
| `danube auth` | Authenticate via browser (like `gh auth login`) |
| `danube login` | Authenticate with an API token |
| `danube logout` | Remove stored credentials ([linked config files](#the-config-file)) |
| `danube whoami` | Show authenticated user and teams |
| `danube operations inspect <id>` | Show the state of a long-running operation |
| `danube operations wait <id>` | Block until an operation is terminal (`--timeout 30m`) |
| `danube upgrade` | Update the CLI (`--check` to see what would happen) |
| `danube config get` | Show CLI settings |
| `danube config set auto-update <true\|false>` | Toggle automatic same-major updates |

#### The config file

`danube login` stores the token in `~/.danube/config.json`, readable by you only. It may be a symlink or a hard link
(dotfiles managers), and the CLI keeps it one:

- `danube logout` deletes an ordinary file. A linked one is kept and emptied, so the token does not stay readable
  under its other name. If the token cannot be removed (a read-only
  file system, or a file you do not own), the command says where it is and fails.
- A save replaces the file in one step, except for a hard link, which has to be rewritten in place. A crash, or two
  saves at the same moment, can leave such a file unreadable; `danube login` writes it again. Hard-link snapshots of
  it (`cp -al`) change with it.

#### Staying up to date

Whenever a newer version is out, every interactive run says so on **stderr** —
a bare `danube`, `--help`, a successful command and a failed one alike. npm is
asked at most every six hours, with a one-second deadline, and an unreachable
registry is not retried until the next window. The notice never appears during
`--json`, when stderr is not a TTY, when `CI` is set, or when
`DANUBE_NO_UPDATE_CHECK` is set — so scripts and agents are never nudged and
never change version underneath a pipeline.

`danube upgrade` installs the update. It always asks npm directly, whatever the
notice last saw and whatever `CI` says. Prefer it over `npm install -g`: it
detects how the CLI was installed, and under a version manager (volta/asdf/fnm)
or against a directory it cannot write it refuses **before** running npm and
names the command that will work — rather than failing partway through and
leaving a half-written install.

`danube config set auto-update true` opts in to having same-major updates
installed for you. **A major upgrade is never installed automatically**,
however this is set: it is announced as breaking and left for you to run,
because a major renames codes and changes semantics. For pre-1.0 versions each
minor counts as a major, per semver.

### VPS Instances (`danube vps`)

| Command | Description |
|---|---|
| `danube vps ls` | List all VPS instances |
| `danube vps create` | Create a new VPS (interactive or flags) |
| `danube vps get <name-or-id>` | Show VPS details and connection info |
| `danube vps update <name-or-id>` | Update VPS config (must be stopped) |
| `danube vps rm <name-or-id>` | Delete a VPS instance (`--permanent` erases at once) |
| `danube vps restore <name-or-id>` | Take back a delete that is still waiting to be erased |
| `danube vps delete-protection <name-or-id> on\|off` | While on, delete, reinstall and restore are refused (`create --delete-protection` sets it from the start) |
| `danube vps start <name-or-id>` | Start a stopped VPS |
| `danube vps stop <name-or-id>` | Stop a running VPS |
| `danube vps reboot <name-or-id>` | Reboot a running VPS |
| `danube vps reinstall <name-or-id>` | Reinstall OS (destroys all data) |
| `danube vps status <name-or-id>` | Show current status and capabilities |
| `danube vps metrics <name-or-id>` | Show CPU/memory/storage/network usage |
| `danube vps password <name-or-id>` | Show SSH password (with confirmation) |
| `danube vps images` | List available OS images |
| `danube vps snapshots ls` | List snapshots (optional `--instance <name-or-id>`; alias `snapshot`) |
| `danube vps snapshots create <name-or-id> --name <name>` | Create a snapshot |
| `danube vps snapshots restore <snapshot-id>` | Replace the source VPS disk with the snapshot |
| `danube vps snapshots clone <snapshot-id> --name <new>` | Create a NEW VPS from the snapshot (10-30 min; 404 = not enabled for your account or no such snapshot, 409 = another clone running, 422 = not exported / limit / name) |
| `danube vps snapshots rm <snapshot-id>` | Delete a snapshot |

#### Create a VPS

```bash
# Interactive
danube vps create

# With flags
danube vps create \
  --name my-server \
  --image ubuntu-24.04 \
  --plan nano_shared \
  --ssh-key-id <key-id>
```

Plans and prices in the interactive picker are fetched live from the API. With
SSH key authentication it offers your account's keys, your default key first
and already selected. A token without `ssh-key:read` is asked for the key's ID
instead, and an account with no key is offered a password.

#### Power management

```bash
danube vps stop <name-or-id>
danube vps start <name-or-id>
danube vps reboot <name-or-id>
```

### Object Storage (`danube storage`)

| Command | Description |
|---|---|
| `danube storage buckets ls` | List all buckets |
| `danube storage buckets create` | Create a new bucket |
| `danube storage buckets get <name-or-id>` | Show bucket details |
| `danube storage buckets update <name-or-id>` | Update bucket settings |
| `danube storage buckets rm <name-or-id>` | Delete a bucket |
| `danube storage buckets delete-protection <name-or-id> on\|off` | While on, deleting the bucket is refused; objects in it can still be deleted (`create --delete-protection` sets it from the start) |
| `danube storage buckets metrics <name-or-id>` | Show bucket metrics |
| `danube storage keys ls` | List all access keys, with their id and scope |
| `danube storage keys create` | Create a new access key (`--name`, `--expires`, `--scope`, `--bucket`) |
| `danube storage keys get <id>` | Show access key details: scope, ARN and buckets |
| `danube storage keys revoke <id>` | Revoke an access key |
| `danube storage policy get <bucket>` | Show a bucket's policy status and its custom statements (`--effective`) |
| `danube storage policy set <bucket>` | Replace the custom statements (`--file`, `--statements`, `--clear`, `--yes`, `--wait`, `--wait-timeout`) |
| `danube storage policy grant <bucket>` | Give a key access to a folder, or to the whole bucket (`--key`, `--folder`, `--whole-bucket`, `--level`, `--wait`, `--wait-timeout`) |

#### Create a bucket

```bash
# Interactive
danube storage buckets create

# With flags
danube storage buckets create --name my-bucket --region fsn1 --versioning
```

#### Update bucket settings

```bash
danube storage buckets update <name-or-id> --size-limit 10GB --encryption
danube storage buckets update <name-or-id> --public --display-name "My Assets"
```

#### Manage access keys

```bash
danube storage keys create --name "deploy-key"
danube storage keys ls
danube storage keys revoke <id>
```

##### Where a key reaches

```bash
# Every bucket of the project (the default, and what a create with no --scope makes)
danube storage keys create --name "deploy-key" --scope team

# Only the buckets you name, each with a level: read, readwrite or full
danube storage keys create --name "reports" --scope buckets \
  --bucket reports:read --bucket exports:readwrite

# No access of its own: it reaches only what a bucket policy allows it
danube storage keys create --name "invoices-service" --scope none
```

- `--bucket <bucket>:<level>` is repeatable (1 to 50) and takes a bucket by its exact name or its
  full id (never the beginning of an id: this decides which buckets the key reaches). It needs an
  explicit `--scope buckets`: a key created without a scope reaches every bucket, so the CLI
  refuses to guess one from a list of buckets. `--scope team` and `--scope none` take no
  `--bucket`. A flag that takes one value, such as `--scope`, is refused when it is given twice.
- The new key's scope and ARN are printed (`--json` carries `scope`, `arn` and
  `bucket_permissions` next to the id and secret). The ARN is what a bucket policy names; it is
  `null` for a team key, which signs as the team. `keys get <id>` shows it again, and `keys ls`
  shows each key's id, which `keys get`, `keys revoke` and `storage policy grant --key` take.
- A key with scope `none` reaches nothing until a policy allows it: the output ends with the
  `danube storage policy grant` commands to run next.
- A platform that does not support `--scope none` yet answers 422 ("The selected scope is
  invalid."), and the CLI says so. If the platform ever answers with a key whose scope is not the
  one you asked for, the CLI exits 1 **without printing the secret**, revokes the key it has just
  created, and says whether that worked (when it did not, it gives the `keys revoke <id> --yes`
  command to run). `--json` reports it as `storage.key_scope_not_applied`, with `revoked` and
  `revoke_command`.
- If the platform accepts the request but its answer cannot be read, the key may exist and its
  secret is unknown: the CLI exits 1 and says to run `danube storage keys ls`
  (`storage.key_answer_unreadable` under `--json`).
- `keys ls` and `keys get` show a key past its expiry date as `expired`.

#### Bucket policies

A bucket's policy decides who can reach it. The **custom statements** are the ones you write;
the **effective policy** is those merged with the statements the platform manages (public
access, the buckets chosen for scoped keys, its own access).

```bash
danube storage policy get my-bucket                  # status + the custom statements
danube storage policy get my-bucket --effective      # + the whole policy the gateway enforces

# Give a key (its id, S3 access key id or name) a folder, or the whole bucket
danube storage policy grant my-bucket --key invoices-service --folder invoices --level readwrite
danube storage policy grant my-bucket --key invoices-service --whole-bucket --level read

# Replace the custom statements
danube storage policy set my-bucket --file policy.json
cat policy.json | danube storage policy set my-bucket --file - --yes
danube storage policy set my-bucket --statements '[{"Effect":"Deny","Principal":"*","Action":["s3:DeleteObject"]}]'
danube storage policy set my-bucket --clear

# Round trip: edit what is stored, send it back (an empty list is refused: use --clear)
danube storage policy get my-bucket --json | jq '.data.custom_policy_statements' > policy.json
```

- **`set` replaces every custom statement.** The input is a list of statements or a full policy
  document (`{"Version": ..., "Statement": [...]}`, of which only the list is sent). It is read
  and checked before anything is sent: it must be UTF-8 (bytes that are not are refused, never
  replaced; a UTF-8 byte order mark is fine), valid JSON, and at most 256 KiB. An empty list is
  refused, because it would remove every statement: `--clear` does that on purpose. `set` asks for
  confirmation first: `--yes` (or `--force`) skips the question, and a non-interactive run, or
  `--json`, fails with exit 5 without it, before anything is read or sent. Statements from the
  standard input (`--file -`) always need `--yes`, even at a terminal, because the question would
  be read from the input that was just used up. What a statement may say is checked by the API,
  which names a refused statement by its position.
- **`grant` adds, it never replaces**, and asking twice changes nothing. Grants add up: a key that
  holds `full` on a folder and is granted `read` there keeps `full`; to narrow access, replace the
  custom statements (the CLI says so when the key already has other statements in the policy).
  Name `--folder <path>` or `--whole-bucket`: the whole bucket is never inferred, and an empty
  folder is refused. `--level` is `read` (get objects), `readwrite` (also add and overwrite) or
  `full` (also delete). `<key>` must be a key with an identity of its own (scope `buckets` or
  `none`); the API refuses a team key. Every warning the API returns is printed, for instance that a
  key chosen for a bucket keeps its access to all of it.
- **Names are exact.** A bucket is named by its exact name or full id, never by the beginning of an
  id; two buckets with one name are refused, and so are two keys with one name (revoked and
  expired keys do not count, so a rotated key keeps its name). `--json` carries the ids the names
  resolved to in `meta.bucket_id` (and `meta.key_id` for `grant`).
- **A change is saved at once and applied in the background**, so `set` and `grant` report
  `Status: updating`. `active` means *no change is being applied any more*; it does **not** prove
  the storage gateway holds the change, because a change the gateway refused ends as `active` too.
  `danube storage policy get` shows what is stored. To be sure what the gateway holds, read the
  policy with S3 `GetBucketPolicy`, or repeat the command, which sends the document again.
- **`--wait`** polls every 2 seconds until the status is no longer `updating` (60 seconds by
  default; `--wait-timeout 90`, `90s`, `2m`). The timeout is a ceiling: a poll still in flight is
  cut when it passes, and the last look at the policy is given one more second, so a wait ends
  within about its timeout plus a second. If the timeout comes first the change was accepted and
  has not failed: the CLI says so and exits **75**. A bucket that ends in any status other than
  `active` exits 1. Under `--json` the result is one envelope, with `meta.waited_ms` and
  `meta.settled`. If a poll fails after the change was accepted, `--json` still prints one
  envelope: the accepted document, `meta.accepted: true` and the error
  `storage.policy_wait_failed` (with `status`, and `retry_after_seconds` when the API sent a
  Retry-After), and the exit code is the one the same failure has elsewhere.
- Policies can be edited on the buckets that have the policy editor in the console. For any other
  bucket, or on a platform that does not offer the policy API yet, the API answers 404, and the CLI
  says it is either no such bucket or the editor is not available for this bucket or platform. When
  the bucket list already says the bucket is not on the endpoint that supports policies, the CLI
  says exactly that.
- Reading a policy needs the `storage:read` ability; changing one needs both `storage:read` and
  `storage:write`, and a 403 from a token that lacks them says so (a 403 about the person's role
  is shown as it is). A change made with a token emails its owner ("bucket policy changed"). If
  the bucket's policy is still being applied, the API answers 409 and nothing is saved: try again
  after the seconds it names. In `--json` mode an API error carries `retry_after_seconds` when the
  API sent a Retry-After.

### Container Registry (`danube registry`)

| Command | Description |
|---|---|
| `danube registry login` | Create a key and sign Docker in with it (`--scope`, `--name`, `--expires-in`, `--expires-at`); see "Pushing images" above |
| `danube registry verify-push <repo>` | Check a push would be permitted, including the login Docker will present |
| `danube registry keys ls` | List registry access keys (`--active`: neither revoked nor expired) |
| `danube registry keys create <name>` | Create a key (`--scope push_pull\|pull`, `--expires-in 24h`, `--expires-at <iso>`) |
| `danube registry keys rm <id>` | Revoke a key (alias `revoke`; `--force`/`--yes`; repeating it is harmless) |

```bash
danube registry keys create ci --scope push_pull --expires-in 30d
echo "$TOKEN" | docker login cr.danubedata.ro -u <username> --password-stdin
```

- The token (`cr_...`) is shown once, when the key is created; save it then. `--json` returns it as
  `data.token` next to the key's fields. `--expires-in` takes `90m`, `24h` or `30d`.
- A key's name is unique in the project, revoked keys included. Creating a key needs the
  `registry:credentials` token ability and the project owner, listing needs `registry:read`.

### Cache Instances (`danube cache`)

Managed Redis / Valkey / Dragonfly in-memory stores.

| Command | Description |
|---|---|
| `danube cache ls` | List all cache instances |
| `danube cache create` | Create a new cache (interactive or flags) |
| `danube cache get <name-or-id>` | Show cache details |
| `danube cache update <name-or-id>` | Update resource profile or name |
| `danube cache rm <name-or-id>` | Delete a cache instance |
| `danube cache start <name-or-id>` | Start a stopped cache |
| `danube cache stop <name-or-id>` | Stop a running cache |
| `danube cache connection-info <name-or-id>` | Show connection URL and password |
| `danube cache metrics <name-or-id>` | Show memory, connections, hit ratio, and health |
| `danube cache dns enable <name-or-id>` | Enable public DNS |
| `danube cache dns disable <name-or-id>` | Disable public DNS |
| `danube cache snapshots ls` | List snapshots (optional `--instance <name-or-id>`) |
| `danube cache snapshots create <name-or-id> --name <name>` | Create a snapshot |
| `danube cache snapshots restore <snapshot-id>` | Restore into source instance |
| `danube cache snapshots clone <snapshot-id> --name <new>` | Clone into a new instance |
| `danube cache snapshots rm <snapshot-id>` | Delete a snapshot |

#### Create a cache

```bash
# Interactive
danube cache create

# With flags
danube cache create --name my-cache --provider redis --datacenter fsn1 --profile small
```

Plans and prices in the interactive picker are fetched live from the API.

### Database Instances (`danube database` / `danube db`)

Managed MySQL / PostgreSQL / MariaDB with read-replica support.

| Command | Description |
|---|---|
| `danube database ls` | List all database instances |
| `danube database create` | Create a new database (interactive or flags) |
| `danube database get <name-or-id>` | Show database details |
| `danube database update <name-or-id>` | Update resource profile or name |
| `danube database rm <name-or-id>` | Delete a database instance (`--permanent` erases at once) |
| `danube database restore <name-or-id>` | Take back a delete that is still waiting to be erased |
| `danube database delete-protection <name-or-id> on\|off` | While on, delete and restore are refused (`create --delete-protection` sets it from the start) |
| `danube database start <name-or-id>` | Start a stopped database |
| `danube database stop <name-or-id>` | Stop a running database |
| `danube database credentials <name-or-id>` | Show connection URL, username, and password |
| `danube database ca-certificate <name-or-id> [--output <path>]` | Download the public PostgreSQL CA certificate |
| `danube database tls status <name-or-id> [--output <path>]` | Show public TLS state and optionally export the pending trust bundle |
| `danube database tls ca-stage <name-or-id> --mode managed\|byo --expected-revision <n>` | Stage a CA without activating it |
| `danube database tls ca-activate <name-or-id> --stage-id <uuid> --fingerprint <sha256> --expected-revision <n> --clients-trust-ca` | Activate the reviewed CA after clients trust it |
| `danube database tls ca-cancel <name-or-id> --stage-id <uuid> --expected-revision <n>` | Cancel a specific pending CA |
| `danube database tls ca-rollback <name-or-id> --fingerprint <sha256> --expected-revision <n> --clients-trust-ca` | Restore the previous CA after clients trust it |
| `danube database metrics <name-or-id>` | Show memory, connections, query throughput, and health |
| `danube database dns enable <name-or-id>` | Enable public DNS |
| `danube database dns disable <name-or-id>` | Disable public DNS |
| `danube database replicas ls <name-or-id>` | List read replicas |
| `danube database replicas add <name-or-id> --count <n>` | Add one or more replicas |
| `danube database replicas rm <name-or-id> <index>` | Remove replica by index |
| `danube database replicas status <name-or-id>` | Show per-replica replication lag |
| `danube database snapshots ls` | List snapshots (optional `--instance <name-or-id>`) |
| `danube database snapshots create <name-or-id> --name <name>` | Create a snapshot |
| `danube database snapshots restore <snapshot-id>` | Restore into source instance |
| `danube database snapshots clone <snapshot-id> --name <new>` | Clone into a new instance (keeps the source database name) |
| `danube database snapshots rm <snapshot-id>` | Delete a snapshot |

#### Create a database

```bash
# Interactive
danube database create

# With flags
danube database create --name my-db --provider postgresql --datacenter fsn1 --profile small --database-name app
```

Plans and prices in the interactive picker are fetched live from the API.

#### Verify a PostgreSQL connection

Download the public CA certificate to a new file, then verify the server's
hostname and certificate when connecting:

```bash
danube database ca-certificate my-db --output ca.pem
psql "host=<database-endpoint> port=<port> dbname=app user=<username> sslmode=verify-full sslrootcert=ca.pem"

# Print PEM, or retrieve the public certificate with its metadata.
danube database ca-certificate my-db
danube database ca-certificate my-db --json
```

`--output` creates an owner-only file (mode `0600`) and refuses to replace an
existing file or follow a symlink. Without it,
the command prints PEM to stdout. `--json` returns `ca_certificate`, `expires_at`
and `fingerprint_sha256` in the standard envelope. The complete PEM bundle is
preserved when it contains overlapping CAs during rotation. Only operator-managed
PostgreSQL databases have a CA to download; no password or private key is
included. Use the port of the endpoint you connect to: a public endpoint's port
is not necessarily 5432.

#### Stage and activate a PostgreSQL CA

TLS lifecycle commands require the exact instance name or full ID. Every
change requires the revision you reviewed in `tls status`; a stale revision
fails rather than applying a change against newer state.

```bash
danube database tls status my-db --json

# Use the revision from that status; staging never activates the CA.
danube database tls ca-stage my-db --mode managed --expected-revision <revision> --output trust-bundle.pem

# Or provide your own CA and its private key using file paths only.
danube database tls ca-stage my-db --mode byo --expected-revision <revision> \
  --ca-certificate-file ./my-ca.pem --ca-private-key-file ./my-ca.key \
  --output trust-bundle.pem

# Install the old+new public trust bundle in every client before activation.
danube database tls status my-db --json
danube database tls ca-activate my-db --stage-id <pending-id> \
  --fingerprint <pending-fingerprint> --expected-revision <latest-revision> --clients-trust-ca
```

The two staging examples are alternatives. Public bundle exports create new
files and refuse overwrites. `tls status --output <new-path>` can export the
pending bundle again. Private key contents are never accepted inline or
printed: an error from BYO staging that holds a line of the key file is
replaced by a general one.

Your own CA has to be:

- one self-signed ECDSA root certificate (P-256 or P-384, not RSA, no
  intermediate chain) with its matching private key, both PEM;
- an unencrypted private key;
- allowed to sign certificates, valid now and for at least 100 more days;
- at most 32768 bytes per file.

Activation and rollback require `--clients-trust-ca`, an acknowledgement that
every client trusts the destination CA. There is no automatic activation. Read
status after a change to check its operation; an accepted change does not mean
the database has finished applying it. For rollback, use `previous.fingerprint_sha256`
from TLS status and make sure clients still trust that CA before acknowledging.

### Queue Instances (`danube queue`)

Managed RabbitMQ brokers and Kafka clusters. Commands that change or delete something, or that read credentials (`rm`, `update`, `start`, `stop`, `connection-info`, `users`, `schema-registry`, `client-properties`), take a queue by its exact name or full id, never by the beginning of an id.

| Command | Description |
|---------|-------------|
| `danube queue ls [--provider rabbitmq\|kafka]` | List queue instances |
| `danube queue create` | Create a queue instance (interactive or flags) |
| `danube queue get <name-or-id>` | Show details |
| `danube queue connection-info <name-or-id>` | Show connection details (Kafka: bootstrap address, SASL settings, kcat and Java snippets) |
| `danube queue rm <name-or-id>` | Delete a queue instance and its data |
| `danube queue users <queue>` | List a Kafka cluster's users and their ACL rules |
| `danube queue users create <queue> <name> --acl <spec>...` | Create a Kafka user; the password is shown once |
| `danube queue users update <queue> <name> --acl <spec>...` | Replace the user's ACL rules (`--none` removes all access) |
| `danube queue users rotate-password <queue> <name>` | New password, shown once (old one stops working) |
| `danube queue users rm <queue> <name>` | Delete a Kafka user |
| `danube queue schema-registry <queue>` | Show the Schema Registry add-on (status, URL, username, password) |
| `danube queue schema-registry enable\|disable\|rotate-password <queue>` | Manage it; `enable` asks to confirm the monthly price (`--yes` skips) |
| `danube queue client-properties <queue> [-o file]` | Write the Kafka client properties file (mode 600, no overwrite without `--force`, `-o -` prints) |

```bash
# Kafka (write the version as --version=4.3)
danube queue create --name events --provider kafka --profile kafka-small --version=4.3
danube queue connection-info events

# Users and ACLs: <resource>:<name>:<literal|prefix>:<ops>, repeat --acl for more rules
danube queue users create events orders-app \
  --acl topic:orders.:prefix:read,write,describe \
  --acl group:billing:literal:read
danube queue users update events orders-app --acl cluster:describe   # replaces all rules

# Schema Registry and a ready-made client config
danube queue schema-registry enable events
danube queue client-properties events -o events.properties
```

ACL resources: `topic`, `group`, `transactional_id` (`<name>[:<literal|prefix>]:<ops>`, `literal` by default; `*` with `literal` means all; a name may contain colons, e.g. `group:app:consumer:prefix:read`; a name ending in `:literal` or `:prefix` needs the pattern written out) and `cluster` (operations only, e.g. `cluster:describe`). A queue named `ls`, `create`, `update`, `rm`, `rotate-password`, `show`, `enable` or `disable` is addressed by its id under `users` and `schema-registry`. The server has the final say on limits such as the number of rules.

Kafka clusters do not support stop/start, snapshots or plan changes yet; the API says so when you try.

### Parameter Groups (`danube parameter-groups` / `danube pg`)

Reusable engine configurations for cache / database / queue instances. System groups are read-only — clone them to customize.

| Command | Description |
|---|---|
| `danube pg ls [--type cache\|database\|queue] [--provider <p>]` | List groups (team + system) |
| `danube pg create --name <n> --type <t> --provider <p> --parameters <json\|@file.json> [--locked key1,key2]` | Create a new group |
| `danube pg get <id>` | Show group with parameters (locked keys highlighted) |
| `danube pg update <id> [--name] [--parameters ...] [--locked ...] [--default\|--no-default]` | Update team-owned group |
| `danube pg rm <id>` | Delete team-owned group (fails if in use) |
| `danube pg clone <id> [--name <new>]` | Clone into your team (typical for system groups) |

#### Create from a JSON file

```bash
# redis.json: { "maxmemory-policy": "allkeys-lru", "timeout": 0 }
danube pg create \
  --name my-redis \
  --type cache --provider redis \
  --parameters @redis.json \
  --locked maxmemory-policy
```

### Firewalls (`danube firewalls`)

| Command | Description |
|---|---|
| `danube firewalls ls` | List firewalls |
| `danube firewalls get <name-or-id>` | Show rules and attached instances |
| `danube firewalls create --name <n> [--description <text>] [--rules <json\|@file\|->]` | Create a firewall |
| `danube firewalls update <name-or-id> [--name] [--description] [--rules]` | Update it; `--rules` replaces the whole set (asks before removing a rule) |
| `danube firewalls rm <name-or-id>` | Delete it (detach it first) |
| `danube firewalls attach <name-or-id> --vps <instance>` | Attach; or `--cache`, `--database`, `--queue`, `--rapids` |
| `danube firewalls detach <name-or-id> --vps <instance>` | Detach (asks first) |
| `danube firewalls deploy <name-or-id>` | Apply the rules to the attached instances |

On a VPS, outbound traffic is allowed unless a rule denies it. Inbound is closed only for the protocols, and the address family (IPv4 or IPv6), that an inbound allow rule covers, so an allow from an IPv4 source leaves IPv6 open (`danube firewalls create --help` says more).
Changing rules does not change what is enforced until you deploy. Commands that change something take the exact name or ID.

```bash
danube firewalls create --name web \
  --rules '[{"name":"https","direction":"inbound","protocol":"tcp","port":443,"source_ips":["0.0.0.0/0"]}]'
danube firewalls attach web --vps web-1

# Change one rule: edit the listed set and send it back whole
danube --json firewalls get web | jq .data.rules > rules.json
danube firewalls update web --rules @rules.json
danube firewalls deploy web
```

### SSH Keys (`danube ssh-keys`)

SSH keys belong to your user, not to a project.

| Command | Description |
|---|---|
| `danube ssh-keys ls` | List your keys |
| `danube ssh-keys get <name-or-id>` | Show a key and its public key |
| `danube ssh-keys create --name <n> --file ~/.ssh/id_ed25519.pub [--default]` | Add a public key (or `--public-key <key>`, or `--file -`) |
| `danube ssh-keys rm <name-or-id>` | Delete a key |

### Kubernetes (`danube kubernetes` / `danube k8s`)

| Command | Description |
|---|---|
| `danube k8s ls` | List clusters |
| `danube k8s get <name-or-id>` | Show a cluster and its node pools |
| `danube k8s create --name <n> --k8s-version <v> --plan <p> --nodes <count>` | Create a cluster with one node pool |
| `danube k8s create --name <n> --k8s-version <v> --pool <name:plan:count> ...` | Create a cluster with several pools |
| `danube k8s scale <name-or-id> --count <n> [--pool <pool>]` | Set a pool's worker count (asks before scaling down) |
| `danube k8s pools add <name-or-id> --name <n> --plan <p> --count <n>` | Add a node pool |
| `danube k8s pools rm <name-or-id> <pool>` | Drain and remove a node pool |
| `danube k8s rm <name-or-id>` | Delete a cluster and all its nodes |

Worker plans are dedicated-CPU plans. Download the kubeconfig from the cluster's page in the web console.

### Volumes (`danube volumes`)

Block volumes of VPS instances. A volume name is unique per VPS, so add `--vps <name-or-id>` when several share it.

| Command | Description |
|---|---|
| `danube volumes ls [--vps <name-or-id>]` | List volumes |
| `danube volumes get <name-or-id>` | Show a volume |
| `danube volumes create <vps> --name <n> --size <gb>` | Create a volume (10 to 500 GB) and attach it |
| `danube volumes update <name-or-id> --size <gb>` | Make it larger (alias `resize`; it cannot shrink) |
| `danube volumes rm <name-or-id>` | Delete it and all its data (there is no detach) |

### Private Networks (`danube networks` / `danube private-networks`)

| Command | Description |
|---|---|
| `danube networks ls` | List networks |
| `danube networks get <name-or-id>` | Show a network and the VPS instances on it |
| `danube networks create --name <n> --ip-range 10.0.0.0/24` | Create a network |
| `danube networks rm <name-or-id>` | Delete it (detach every VPS first) |
| `danube networks attach <network> <vps> [--ip <address>]` | Attach a VPS |
| `danube networks detach <network> <vps>` | Detach a VPS (asks first) |
| `danube networks retry <network> <vps>` | Retry a waiting attachment |

### Static Sites (`danube pages`)

| Command | Description |
|---|---|
| `danube pages link` | Link directory to a static site |
| `danube pages deploy` | Deploy the linked site |
| `danube pages deployments ls` | List deployments |
| `danube pages deployments rollback <rev>` | Roll back to a revision (`--no-wait` to return once accepted) |
| `danube pages domains ls` | List the default and custom domains |
| `danube pages domains add <domain>` | Add a custom domain and print the DNS records to create |
| `danube pages domains remove <domain>` | Remove a custom domain |
| `danube pages domains verify <domain>` | Verify DNS for a domain and report the result (`--no-wait` to only start it) |

Every `pages` command acts on the linked site in the project it was linked in,
whichever project `danube project use` has selected since.

#### Deploy

```bash
danube pages deploy              # Deploy current directory
danube pages deploy --dir dist   # Deploy a specific directory
danube pages deploy --no-wait    # Don't wait for build
```

A deploy waits for the build it started, then for the platform to publish the
new revision, then until the site's URL actually serves it — and only then
prints `Live at`. Under `--json` the result carries `revision`, `url` and
`live`; a failed deploy is a `success: false` envelope with a
`static_site.*` error code.

### Rapids Containers (`danube rapids`)

Knative-based serverless containers with scale-to-zero.

| Command | Description |
|---|---|
| `danube rapids ls` | List serverless containers |
| `danube rapids get <name-or-id>` | Show serverless container details |
| `danube rapids create` | Create a new serverless container (`--env`, `--env-file`, `--secret`, `--secret-file`) |
| `danube rapids deploy <name-or-id>` | Deploy a serverless container from local directory |
| `danube rapids redeploy <name-or-id>` | Redeploy a container with its current image (rolls out a new zero-downtime revision) |
| `danube rapids update <name-or-id>` | Update a serverless container (`--wait`, `--env`, `--env-file`, `--rm-env`, `--secret`, `--secret-file`, `--rm-secret`, `--initial-scale`, `--scale-down-delay`). Without `--wait` it only reports that the update was accepted |
| `danube rapids rm <name-or-id>` | Delete a serverless container |
| `danube rapids deployments <name-or-id>` | List deployments for a serverless container |
| `danube rapids usage <name-or-id>` | Show usage and billing for a serverless container |
| `danube rapids logs <name-or-id>` | Fetch container logs (`--since 1h`, `--level error`, `--container user-container`, `--cursor`) |
| `danube rapids revisions <name-or-id>` | List Knative revisions with their conditions, plus Service and Route readiness |
| `danube rapids events <name-or-id>` | Curated platform events for the container's service, revisions and pods |
| `danube rapids diagnose <name-or-id>` | Correlate status, revisions, events and logs into ranked findings with remediation |
| `danube rapids apply` | Create-or-update idempotently (`--wait`, `--idempotency-key`, `--env`, `--env-file`, `--rm-env`, `--secret`, `--secret-file`, `--rm-secret`, `--initial-scale`, `--scale-down-delay`) |
| `danube rapids probe [name]` | Reach the public URL from outside: DNS, TLS, status, cold vs warm latency |
| `danube rapids preflight --image <ref>` | Check namespace, credential, manifest, digest and architecture before deploying |
| `danube rapids run <name-or-id> [-- <command...>]` | **Preview.** Run the container's image ONCE, on demand, as a Kubernetes Job (`--tag`, `--env`, `--env-file`, `--timeout`, `--wait`, `--wait-timeout`, `--no-logs`) |
| `danube rapids runs ls <name-or-id>` | **Preview.** List runs for a container, newest first, 20 to a page (`--limit` up to 200, `--page` for older runs) |
| `danube rapids runs show <name-or-id> <run-id>` | **Preview.** Show one run's status, exit code and timing |
| `danube rapids runs logs <name-or-id> <run-id>` | **Preview.** Fetch a run's logs (`--follow` to poll until terminal) |
| `danube rapids runs cancel <name-or-id> <run-id>` | **Preview.** Cancel an active run |
| `danube rapids schedules ls <name-or-id>` | **Preview.** List a container's recurring runs |
| `danube rapids schedules show <container> <schedule>` | **Preview.** Show one schedule, including why an occurrence was last skipped |
| `danube rapids schedules create <container> [command...]` | **Preview.** Create a schedule (`--name`, `--cron`, `--timezone`, `--tag`, `--timeout`) |
| `danube rapids schedules pause\|resume <container> <schedule>` | **Preview.** Pause a schedule without deleting it, or resume it |
| `danube rapids schedules rm <container> <schedule>` | **Preview.** Delete a schedule (runs it produced are kept) |

`--initial-scale <n>` (on `create`, `update`, `apply`) sets how many instances a
new revision starts with before it counts as ready; `--scale-down-delay
<duration>` (`0`, `30s`, `5m`, `1h`) sets how long the previous revision keeps
its instances after losing traffic. Set both to `0`, alongside `--min-scale 0`,
for a container that runs startup work (migrations, cache warmup) so it never
runs on the old and new revision at once.

Diagnostics notes:

- `logs` and `events` require a token with the `serverless:diagnostics`
  ability; `revisions` needs only `serverless:read`.
- In `--json` mode these emit the API envelope verbatim, so `data.available`,
  `meta.next_cursor` and `meta.retention_days` reach the caller. **An empty
  `data.entries` with `available: true` means the container printed nothing;
  `available: false` means the log store did not answer** — the two are not the
  same answer, and only the second is worth retrying.
- Revision conditions are tri-state: `Unknown` means the rollout is still in
  progress, not that it failed.
- Always pass `--since` to `logs`; without it the query covers only the last
  30 minutes. `--since` reaches back at most 10 days, and `--limit` takes at
  most 500 entries; page on with `--cursor`.

### Environment variables and secrets

```bash
danube rapids update my-api --env-file .env.production --wait    # dotenv file; - reads the standard input
danube rapids update my-api --env DATABASE_HOST=db.internal LOG_LEVEL   # LOG_LEVEL is read from your shell
danube rapids update my-api --secret-file secrets.env --secret API_KEY    # write-only, see below
danube rapids update my-api --rm-secret OLD_KEY
```

- `--env KEY` with no `=` takes the value from the CLI's own environment and fails when it is
  unset, so a value never has to be typed on the command line (where it lands in the process list and
  shell history). `--env-file` reads dotenv text: `KEY=VALUE`, `#` comments, blank lines, an optional
  `export `, single or double quotes (double quotes understand `\n`, `\"`, `\\`), no `$VAR`
  interpolation. `--env` wins over the file.
- **Secrets** (`--secret KEY[=VALUE]`, `--secret-file`, `--rm-secret KEY`, on `create`, `update` and
  `apply`; `--rm-secret` not on `create`) are write-only: the API accepts them and never returns them, so
  `rapids get` lists the names only and nothing, in this CLI or the API, can read a value back. A key
  cannot be both a plain variable and a secret.
- `rapids update` without `--wait` prints `Update accepted; rolling out generation N`: the change is
  recorded and the rollout runs on after the command returns. Pass `--wait` to block until it is live.
- A key is plain or secret, never both. Giving `--secret X` for a key that is plain now moves it in
  the same write and says `moved X from plain to secret` on stderr (also under `--json`). The reverse
  is never done quietly: `--env X` or an `--env-file` line for a key that is a secret is refused before
  anything is written, naming the key; pass `--rm-secret X` as well to turn it back into a plain variable.
- Because a secret cannot be read, `rapids apply --secret` cannot compare it; it sends it on every run.
  When nothing else differs it sends only the secrets (and the environment snapshot), which the platform
  skips as a no-op when the secrets are unchanged, so the run reports `unchanged` (the generation did
  not move) instead of rolling out a revision. If any other field differs, the request carries it too
  and a rollout follows.
- Secret values are stored byte for byte. `--secret KEY=` sets an empty secret (the empty string);
  only `--rm-secret KEY` removes one. In a `--secret-file`, an unquoted value ends at whitespace plus
  `#` and is trimmed, like any dotenv file; quote a value (`KEY="  keep spaces # and hashes  "`) to keep
  it exactly.
- Secrets need a platform that stores them. A platform without them would ignore the field and report
  success, so `update` and `apply` refuse before writing when the container does not list
  `secret_environment_keys` ("nothing was changed"), and `create` fails if the container comes back
  without the secrets you sent.
- A value that spans lines (a PEM key) cannot be written in an `--env-file` or `--secret-file`: each
  variable is one line, and a quote left open at the end of a line is an error. Pass it from your
  environment instead: `KEY="$(cat key.pem)" danube rapids update my-api --secret KEY`. Backtick quotes
  are read like single quotes (literal), and the backticks are not kept.
- A refused `--env` or `--secret` argument is named by its position, never quoted, so a value typed
  by mistake (`--secret DB_PASSWORD hunter2`) does not reach your CI log.

### Rapids runs (preview / early access)

Customers otherwise run migrations by scaling a container up and down, which
can run the command twice. `rapids run` runs the image once instead — at most
one active run per container — as a Kubernetes Job, with a status, an exit
code, and logs:

```bash
danube rapids run my-api --tag "$SHA" --wait -- npm run migrate --force
```

- **Requires the `rapids-runs` account flag.** Until it is enabled, every
  `run`/`runs` endpoint 404s and the CLI prints "Rapids runs are not enabled
  for this account yet." and exits 1.
- `--wait` polls every 3s and streams new log text to **stderr** as it
  arrives (unless `--no-logs`), so stdout stays a single clean document under
  `--json`. Exit code mirrors the run's outcome — see the table below.
- At most one active run per container: starting a second one while the first
  is still going gets a `409` naming the active run's id; `--json` carries it
  in `meta.active_run_id`.
- `runs logs --follow` polls the same way as `run --wait` and exits with the
  same code, so it also works as "attach to a run already started elsewhere
  and block for its result."
- `GET .../runs/{id}/logs` returns the full available text on every call, not
  a delta — the CLI diffs it client-side to print only what is new, and marks
  a `…` gap if the server's own tail window moved out from under it.

## Configuration

### `danube.json`

Optional project config for static site deployments:

```json
{
  "outputDir": "dist",
  "ignore": ["*.map", "test/**"]
}
```

## Environment Variables

| Variable | Description |
|---|---|
| `DANUBE_TOKEN` | API token (alternative to `danube auth`) |
| `DANUBE_API_BASE` | Override the API base URL |
| `DANUBE_TEAM_ID` | Project (team) ID to run against |
| `DANUBE_SITE_ID` | Static site ID (a UUID) for `danube pages` in CI, instead of `.danube/project.json` |
| `CI` | Suppresses update notifications |
| `DANUBE_NO_UPDATE_CHECK` | Suppresses update notifications |

## License

MIT
