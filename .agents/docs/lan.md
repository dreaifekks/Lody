# LANs: machines that reach each other without an account

The local platform has no account service, so nothing tells two installations
that they belong together. A LAN does: it is a self-hosted Streams hub plus the
credential that opens it. Every installation that holds the credential is a
member, sees the other members' machines and projects, and can run agents on
them. This page explains how the pieces fit and [lists the pages](#pages) for
each topic; the invariants stay in the scoped `AGENTS.md` files they link to.

## The pieces

| Piece          | Where                                                                                       | What it does                                                                                                                         |
| -------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Hub            | `apps/cli/src/lib/lan/hub-server.ts`                                                        | The single-node Streams server of `@loro-dev/loro-cli` on loopback, behind a bearer-token gate that is the only network entry        |
| Handover       | `apps/cli/src/lib/lan/hub-handover.ts`, `lan-host.ts`                                       | Moves a hub onto another machine and points the members there                                                                        |
| Settings       | `packages/shared/src/node/lan-hub.ts`                                                       | `lan-hub.json` in the data directory: the LANs of this installation and the name of this machine                                     |
| Contract       | `packages/shared/src/lan-hub.ts`                                                            | What a renderer may know: ids, slugs, invites, users. Never a credential                                                             |
| Membership     | `apps/cli/src/lib/lan/lan-membership.ts`                                                    | One workspace and one gateway per LAN for the running agent service                                                                  |
| Store          | `packages/shared/src/node/lan-hub-store.ts`                                                 | The settings as the desktop shell holds and edits them                                                                               |
| Bridge         | `apps/electron/src/main/services/lan-hub-forward.ts`                                        | Forwards the document routes (`/ds/`) of `lody-hub://<lan id>` to the hub of that LAN and adds its credential                        |
| Follower       | `packages/components/src/providers/local-platform-follower.ts`                              | Keeps the renderer's workspaces equal to the CLI catalog                                                                             |
| Services       | `apps/cli/src/lib/lan/service.ts`                                                           | systemd user units that keep a hub and an agent service running on a server                                                          |
| Terminals      | `apps/cli/src/lib/lan/lan-terminal*.ts`, `apps/cli/src/lib/terminal-services.ts`            | Members open terminals on each other's machines, directly and not through the hub                                                    |
| Files          | `apps/cli/src/lib/lan/lan-files.ts`, `lan-file-handoff.ts`                                  | A message's files reach the machine that runs its session, and a desktop reads a member's files in parts, both directly              |
| Folders        | `apps/cli/src/lib/lan/lan-ssh.ts`, `packages/shared/src/lan-ssh.ts`                         | Where the SSH server of a machine answers, so an editor on another member opens a folder of it                                       |
| Machines       | `apps/cli/src/lib/lan/lan-members.ts`, `lan-fleet-control.ts`                               | What a machine says about itself, the list of machines, and requests between members                                                 |
| Storage        | `apps/cli/src/lib/lan/hub-storage.ts`, `apps/cli/src/lib/archived-session-streams.ts`       | Deletes the entries snapshots replaced while no Streams server runs; a member snapshots the Sessions it archived                     |
| Standby        | `apps/cli/src/lib/lan/lan-hub-standby.ts`, `hub-snapshot.ts`, `hub-failover.ts`             | Keeps a copy of the hub on another server and starts a hub from it when the hub stays away                                           |
| Moves told     | `apps/cli/src/lib/lan/lan-hub-moved.ts`                                                     | Each member's hook after its hub moved, and the alert the new host sends to the phones                                               |
| Requests       | `apps/cli/src/lib/lan/lan-control-channel.ts`                                               | A request of one member to another and its answer, over the connection terminals use                                                 |
| Releases       | `packages/shared/src/lan-release.ts`, `packages/shared/src/node/lan-release.ts`             | What a build follows, how builds are ordered, and the checked download of a release file                                             |
| Service update | `apps/cli/src/lib/lan/lan-self-update.ts`, `lan-machine-control.ts`                         | An agent service that replaces itself with the newest build                                                                          |
| Desktop update | `apps/electron/src/main/services/lan-updater-*.ts`                                          | A desktop application that replaces itself with the newest build                                                                     |
| GitHub         | `apps/cli/src/lib/lan/hub-github.ts`, `lan-github-tokens.ts`, `lan-agent-github.ts`         | One GitHub token on the host for members that have no `gh` login                                                                     |
| Credentials    | `apps/cli/src/lib/lan/hub-credentials.ts`, `lan-credential-sync.ts`, `lan-push-fallback.ts` | Every member keeps a copy of the GitHub token, the APNs key, the phones and the environment table, and uses it while the hub is away |
| Environment    | `apps/cli/src/lib/lan/hub-env.ts`, `lan-env.ts`                                             | One table of environment variables on the host, filled into the `${VAR}` of MCP servers by every member's daemon                     |
| Ports          | `apps/cli/src/lib/lan/lan-tunnel.ts`, `apps/cli/src/lib/local-tunnel-server.ts`             | A program of one member reaches a port another member reaches                                                                        |
| Command        | `apps/cli/src/lib/lan/lan-session-command.ts`                                               | `lody-lan` on the PATH of every session, and the sentence each turn tells the agent about it                                         |
| Usage          | `apps/cli/src/lib/usage/local-usage-ledger.ts`, `packages/components/src/lib/lan-usage.ts`  | Each machine counts what its agents used; the usage page gathers it from every member                                                |
| Shares         | `apps/cli/src/lib/lan/hub-shares.ts`, `lan-shares.ts`, `packages/lan-share-reader`          | The hub keeps published conversations and serves them to readers on a port of their own                                              |

```text
 server                                   desktop
 ┌────────────────────────────┐           ┌───────────────────────────────────┐
 │ lody-lan-hub.service       │           │ renderer ── lody-hub://<lan id> ─┐ │
 │   gate :8788 ── streams    │◀── HTTP ──│ main: bridge adds the credential ◀┘ │
 │ lody-lan-agent.service     │           │ embedded agent service             │
 │   one workspace per LAN    │──────────▶│   one workspace per LAN            │
 └────────────────────────────┘           └───────────────────────────────────┘
        both read lan-hub.json of their own data directory
```

## The desktop bridge admits product renderers

The `lody-hub:` handler accepts a separate random capability generated for each
main-process lifetime. Only a registered product window's trusted main frame
can obtain it through `lan.getBridgeToken`. The local platform follower keeps it
in memory and supplies it to Streams and hub-clock requests as their bearer.
It is not the LAN membership credential and is never synchronized or logged.

Before looking up a LAN or reading a body, the bridge verifies that capability
in constant time. Missing, wrong and previous-process keys return 403; only an
accepted request receives the member credential in main. OPTIONS handles CORS
metadata only, and responses allow the fixed product origin rather than `*`.
Script-enabled local HTML, Managed Preview and other embedded pages receive
neither the capability nor product IPC. See the [security decision](../notes/implemented/bug-fix/2026-11-19-lan-renderer-bridge-authority.md).

## One LAN, one workspace

The id of a LAN is derived from its credential alone, and its workspace id is
that id behind the `lw_` prefix. Two installations that were given the same
credential therefore meet in the same workspace without asking anyone, and a
LAN that moves to another address keeps everything it stores. A changed
credential is another LAN.

An installation may belong to several LANs. The agent service then runs one
workspace per LAN, each attached to its own hub, and the desktop lists them in
the workspace switcher of the sidebar. The name of a LAN and the route slug
derived from it belong to the installation: two machines may call the same LAN
differently.

A LAN uses its fixed Streams gateway for Workspace Meta and Flock documents.
The daemon selects this path from fleet membership and the desktop selects it
from the workspace gateway. Enabling native Workspace Meta on the same machine
leaves these workspaces on their existing Loro replicas. When the desktop reads
the catalog, its native write-back check still applies to each ordinary local
workspace before a renderer can open it.

Session history reads use the bound local command environment's workspace, user
and registered-machine ownership checks, including other members. Hosted Session
sharing grants do not replace that LAN authorization.

The machine is the same in every LAN. Its id is the one in the data directory.
Its name is the host name without the domain of the network it happens to be
on, unless one was chosen with `lody lan name` or in Settings; a chosen name
replaces what a workspace stored, a derived one only replaces a stored host
name that carries a network domain.

## One user per LAN

Visibility and authorization compare user ids: the desktop shows a machine
whose owner is the current user, and an agent service accepts a request of
its own user. The members of a LAN therefore act as one user, like one account
signed in on several devices. That user is derived from the credential, as the
workspace is, so every build that knows the credential agrees on it and an
installation can be updated without the others. It grants nothing: whoever
reaches a hub already holds its credential.

A member of two LANs is two users. Each workspace runs as the user of its own
LAN: the fleet hands a workspace runtime the port with that identity, the local
access oracle answers per workspace, and a desktop window acts as the user of
the workspace its route names. Only what has no workspace uses the user of the
first LAN, which is why a changed first LAN restarts the agent service.

An installation without a LAN keeps the identity and the implicit workspace it
always had. `local-identity.json` remembers which workspace that is, because the
catalog names its owner by whoever reconciled last; leaving the last LAN brings
that workspace back instead of creating an empty one.

## Pages

| Page                                                              | What it covers                                                                               |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [Terminals, ports, files and requests](lan-member-connections.md) | Direct connections between members, `lody-lan` in a session, requests to a machine           |
| [Folders in an editor](lan-folders.md)                            | Opening another member's folder in an editor over SSH                                        |
| [Machines](lan-machines.md)                                       | Machine metadata, the machine list, requests between members, following a change             |
| [Updates, hosting and releases](lan-releases.md)                  | Self-update of services and desktops, `lody lan up`, fork builds, tags and signing           |
| [Moving the hub, standby and failover](lan-host.md)               | Take-over and its pointer, the standby copy and its epochs, what the hub keeps               |
| [GitHub and credentials](lan-credentials.md)                      | The host's GitHub token, the MCP environment table, Settings > GitHub, copies, push fallback |
| [Shared conversations](lan-sharing.md)                            | Publishing, storage, the reader listener, and shares following the hub                       |
| [Usage and Prompt Shortcuts](lan-usage-and-shortcuts.md)          | The per-machine usage ledger and the usage page; shortcuts synced through the hub            |

The limits of a topic close its page.

## Upstream daemon, attachment and preview boundaries

The local platform disables `managedDaemonUpdates`. Its npm-shaped LAN CLI installation
never enters upstream managed-daemon migration, and the local Host lease exposes no
upstream upgrade callback. Starting the local daemon always uses the current CLI,
ignoring residual managed installations; update-status is unavailable and machine
health does not read managed update records. Renderer update controls and their version probes use that
capability too. The manifest-verified fork LAN updater remains the only update path.

Same-machine attachments use the upstream local path/image preparation protocol.
A desktop sending bytes to another LAN member uses the existing local-daemon handoff;
the receipt names the destination member. Directory listing and attachment chunk downloads
use the direct member RPC allowlist and existing local file authority, without a cloud
subscription gate. Hosted downloads retain their entitlement checks. The three attachment/image `*-local` operations remain
private-socket requests to this machine; target handlers reject remote sources. `lody/host-upgrade`
is a private local Host-lease message, not a member RPC.

Ordinary preview and Markdown-link resolution both allow arbitrary paths on the local
platform. Hosted preview retains session-root containment without implicit temporary or
chat roots. LAN GitHub credentials continue through the tagged LAN token port and its
session-owned credential lease.

Both builtin `antigravity` and persisted `registry/antigravity-acp` launch agy. Quota
comes from the print-mode `--print /usage --output-format json` reader in
`apps/cli/src/agent/antigravity-quota.ts` (invoked by `queryLocalAcpRateLimits`), without
creating a model turn or calling Cloud Code directly. Provider quota presentation remains
shared.
