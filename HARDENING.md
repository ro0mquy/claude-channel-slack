# Hardening for the Otherside deployment

This fork of [`retrodigio/claude-channel-slack`](https://github.com/retrodigio/claude-channel-slack)
carries a set of security and robustness changes for running the plugin on an
unattended Mac mini, **next to a Claude Code agent launched with
`--dangerously-skip-permissions`** that has Slack, Asana, and filesystem access.

In that deployment the Slack channel is the remote control surface for a
permission-skipping agent. So the changes below shift every default to
**fail-closed** and remove the launch-time and supply-chain footguns the
upstream defaults carry.

All changes live on the `harden-for-otherside` branch and are reviewable as a
diff against the upstream default branch (`master`). The upstream **Apache-2.0
license is retained and unmodified**; see [`LICENSE`](LICENSE). No upstream
copyright or license headers were changed.

## Provenance

- Derived from a security review of `retrodigio/claude-channel-slack` performed
  in **AgenC mission `875955ec-439b-40af-82cb-d297556cd519`**. The review verdict
  was "use with changes"; this branch applies those changes.
- Upstream: <https://github.com/retrodigio/claude-channel-slack>
- Client: "Otherside" (Tas Zacharis).

## Changes

Each item is a focused commit on `harden-for-otherside`.

### 1. Pin dependencies, commit a lockfile, stop install-on-every-launch
Commit `471a9d8`.

**What:**
- `package.json`: replaced caret ranges with exact resolved versions
  (`@modelcontextprotocol/sdk 1.29.0`, `@slack/bolt 4.7.3`) and added `zod
  4.4.3` as an explicit dependency. `zod` was previously a *phantom* transitive
  import in `server.ts` (it is imported directly but was resolved only via
  `@slack/bolt`).
- Generated and committed `bun.lock`; removed `bun.lock` from `.gitignore`.
- Removed `bun install --no-summary` from the `start` script and changed the
  launch command in `.mcp.json` from running the `start` script to running
  `bun ... server.ts` directly. Dependencies are now installed **once during
  provisioning** (`bun install`), never on every boot.

**Why:** A box that boots a permission-skipping agent must not re-resolve and
re-install its dependency tree from the network on every launch. A transient
registry hiccup or a silently-shifted transitive could otherwise change what
runs. The committed lockfile makes the tree reproducible and reviewable. The
dependency tree was reviewed: all three are reputable packages and the installed
tree has no malicious postinstall scripts.

### 2. Lock down access-control defaults to fail-closed
Commit `6668d02`. **(Most safety-critical.)**

**What:**
- `server.ts` `defaultAccess()`: shipped default `dmPolicy` changed from
  `'pairing'` to `'allowlist'` with an empty `allowFrom`. `readAccessFile()`
  now also defaults a missing `dmPolicy` to `'allowlist'`, not `'pairing'`.
- `gate.ts` `decideChannelPolicy()`: humans were **default-ALLOW**, so an empty
  channel `allowFrom` let *any* human in an opted-in channel trigger the agent
  via @mention. It is now **fail-closed for both humans and bots**: explicit
  `allowFrom` membership is required, and an empty list authorizes nobody. The
  pre-existing bot default-deny behavior is preserved.
- `server.ts` system-prompt instructions: fixed the text that told Claude an
  empty channel `allowFrom` means "any @mention is authorized". That claim was
  now false and could cause over-delivery.
- `gate.test.ts`: updated the human-path tests that assumed default-allow; added
  tests asserting empty `allowFrom` drops humans (with and without
  `requireMention`). The bot-path tests already asserted default-deny and stay
  green. **44 tests pass.**
- `ACCESS.md` and `README.md`: rewrote the DM-policy and channel-`allowFrom`
  sections, reordered `allowlist` to the top as the default, added hardening
  warnings, rewrote the setup flow to add a user id explicitly (instead of
  DM-the-bot-to-pair), and fixed the schema example.

**Why:** With `pairing` as the DM default, any stranger who DMs the bot can
start a self-onboarding code exchange. With humans default-allow on channels,
anyone in an opted-in channel can drive the agent. Both are unacceptable when
the thing on the other end skips permission prompts. Fail-closed: nobody in
until the operator explicitly puts them in.

### 3. Move the default state dir off `~/.claude`
Commit `eb5c441`. Fixes upstream issue
[#3](https://github.com/retrodigio/claude-channel-slack/issues/3).

**What:**
- `server.ts`: changed the `STATE_DIR` default from
  `~/.claude/channels/slack` to `~/.config/claude-slack`. The `SLACK_STATE_DIR`
  env override is unchanged.
- Updated every reference to the old path across `server.ts` comments and
  system-prompt strings, `README.md`, `ACCESS.md`, `routes.example.json`, the
  skills (`access`, `configure`, `threads`, which read and write the state dir
  by hardcoded path, so they had to track the new default or they would operate
  on a directory the server never reads), and the orchestrator templates. Real
  Claude Code paths (`~/.claude/projects`, `~/.claude.json`, `~/.claude/skills`)
  were intentionally left untouched.

**Why:** Recent Claude Code (2.1.187, the version on the client box) treats
paths under `~/.claude` as protected and prompts for confirmation on
reads and writes there. The plugin writes thread, access, lock, and inbox state
on every inbound message, so under the old default those writes raise
confirmation prompts that stall an unattended dispatcher.

### 4. Guard the raw-inbound debug log
Commit `d794de9`.

**What:** `SLACK_INBOUND_LOG` writes full raw Slack events (which can embed
secrets) to a plaintext `.jsonl`. It is **off by default and stays that way**.
This commit only hardens the warnings: an explicit "never enable on a
client/production box" note in the `server.ts` comment and in `README.md`
(Security Model bullet plus troubleshooting note), with safe-handling guidance.

**Why:** Raw payloads routinely carry secrets (for example, a monitoring webhook
token embedded in an alert URL). On a client box this flag must never be turned
on.

### 5. Document the permission-relay trust boundary
Commit `6041b8b`. **(Docs only.)**

**What:** Added a prominent callout in `README.md` (under Permission Relay) and
`ACCESS.md` (Security Notes): the DM `allowFrom` list is a **remote-control
list**, not a chat allowlist. Anyone on it can approve or deny the agent's tool
calls, authorizing it to run commands, write files, and act on
Slack/Asana/filesystem. Keep it to the client only.

**Why:** The permission relay's blast radius is the entire capability of a
permission-skipping agent. The operator must understand that adding a name to
`allowFrom` hands that person the keyboard.

### 6. Add CI
Commit `8185979`.

**What:** `.github/workflows/ci.yml` runs `bun install --frozen-lockfile` plus
`bun test` on push and PR. `--frozen-lockfile` fails if `package.json` and
`bun.lock` drift apart, reinforcing change 1.

**Why:** Gate future edits so the access gate, renderer, and dispatcher cannot
regress silently.

## Verification

- `bun test`: **44 pass / 0 fail** (was 42 at baseline; 2 net-new fail-closed
  tests added in change 2).
- `bun install --frozen-lockfile` succeeds on a clean tree.
- `bun server.ts` parses and reaches the token check (exits cleanly when tokens
  are absent), confirming the new launch path and the edits compile.

## Open items needing a human decision before this runs on the client box

1. **Populate the allowlists.** This branch ships fail-closed with *empty*
   allowlists, so the bot answers nobody until configured. Before go-live, add
   the client's Slack user id to the DM allowlist (`/slack:access allow <id>`)
   and to each opted-in channel's `allowFrom`
   (`/slack:access channel allow <ch> <id>`).
2. **Confirm the `~/.config/claude-slack` default is acceptable**, or set
   `SLACK_STATE_DIR` to a preferred location during provisioning. If a previous
   install left state under `~/.claude/channels/slack`, migrate it.
3. **Decide whether `pairing` mode is ever wanted.** It is no longer the default;
   the box ships allowlist-only. Pairing remains available via
   `/slack:access policy pairing` if self-service onboarding is ever desired
   (not recommended for this deployment).
4. **CI runner availability.** The workflow assumes GitHub-hosted Ubuntu runners
   and `oven-sh/setup-bun@v2`. Confirm Actions is enabled on the fork.
