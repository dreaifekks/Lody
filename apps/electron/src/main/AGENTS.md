# Electron main process

Edit `AGENTS.md`; `CLAUDE.md` symlinks here.
Parent [module rules](../AGENTS.md) apply.

Main authentication uses `auth-fetch.ts` with Electron Chromium networking after
app readiness. Preserve Better Auth cookie hooks and cancellation; never bypass
certificate verification. Behavior: [login Spec](../../../../specs/desktop-browser-login.md).

`AuthService.getSession` preserves the durable-cookie retry result after a rejected
renderer bearer; never replace network/5xx failure with the earlier 401. Cache identity
by auth generation, clearing only on explicit sign-out or definitive rejection. Its
five-second timeout bounds callers, not requests: late results seed cache only if no
answer/rejection committed since request start in that generation. `getSessionToken`
treats unreachable verification as no verdict, uses durable cookie then supplied bearer,
and never starts a second check.
For E2EE directory selection, `auth-storage.ts` retains token-hash/user-ID binding
without expiry. `getCachedSessionIdentity` requires a matching device cookie or bearer;
it grants neither cloud access nor ledger authority. Matching bearers may seed the
in-memory token for later E2EE calls. Notify identity observers only on confirmed changes;
transport uncertainty neither clears binding nor signs out. Renderer bootstrap snapshots
keep their seven-day lifetime.

## Diagnostics

Resource links use `lody://` across channels. Never replace existing handlers; packaged
Windows fills absent handlers on first launch. Forward legacy cloud routes only to
Stable's private alias; OSS never exchanges cloud credentials. Keep callbacks
channel-specific. Validate session resources before dispatch and preserve explicit
workspace identity. Provider import URLs stay installation-local and stage confirmation
only, never cloud auth or Provider writes. Contract: [Magpie import](../../../../specs/magpie-provider-import.md). See [deep links](../../../../specs/deep-links.md).

On cross-channel lease conflicts, hand channel-neutral `session`, `chat/new` or
`provider/import` destinations to the running owner over the bounded lease before
quit. ACK only after binding its launch handler; refused startup rejects handoff.
Never hand off auth/cloud callbacks or load credentials/business modules.

Main-process `console` output, lifecycle, and embedded-CLI supervision reach the
CLI daily log through `desktop-log.ts`; write synchronously, never persist
credentials (redaction is only a backstop), and trace CLI spawns without their
arguments. See the [tracing decision](../../../../.agents/notes/implemented/feature/2026-09-25-daily-log-crash-and-stall-tracing.md).
URL diagnostics retain fixed route names and structural metadata only; arbitrary
URL components and parameter names do not belong in diagnostics.

## Prepared windows

macOS local preparation shares the opt-in spare slot. Bind readiness to sender/target/
generation and cancellation to its source request. Expire unclaimed views; destroy on
source close. Claim adopts identity/reload target without remounting. Activate renderer
effects only after native show.
The [window Spec](../../../../specs/desktop-windows.md) owns the behavior contract.
Background ownership uses Web Locks rather than leader-election IPC:
[decision](../../../../.agents/notes/implemented/feature/2026-09-10-desktop-windows.md).

## Startup theme

- Open product windows on the committed theme. `theme-settings.ts` feeds
  `getInitialMainWindowThemeSource` before BrowserWindow creation for native frames
  and win32 overlays; CSP-hashed boot owns `.dark`. Previews never write the store.
  All import/startup `conf` stores use `createSettingsStoreWithFallback`, or
  `createMainSettingsStore` for new userData stores, so malformed files do not stop launch.

## E2EE key custody

`e2ee-custody.mts` uses Electron OS protection for core custody: explicit Scope,
wrapped KEK and XChaCha20-Poly1305 blobs. It neither joins renderer IPC registration
nor starts at bootstrap. Explicit E2EE IPC creates/reopens account-bound pending
requests and workspace runtimes, exposing public state and room-bound seal/open only.
Keep device credentials in main; forbid arbitrary signing/content-key export. Reject
local composition before auth/native access and check the main account session.
Encrypted adapters support Meta, Loro documents and owning workspace/machine/Code Collab
index/signal Flocks only; close unsupported rooms/plaintext side channels.
`e2ee-custody-electron.ts` gates native factory readiness; reject unavailable encryption
and Linux `basic_text`/unknown backends without plaintext overrides.
`safe-storage-classification.ts` classifies `auth-storage.ts` and `e2ee-custody.mts`:
temporary keychain locks keep auth cookies and throw `DesktopSafeStorageLockedError`
(`e2ee_custody_locked`) without touching `kek.safe-storage`; `EACCES`/`EPERM` stay
`permissions`, text-only `permission denied` stays `storage`.

New content seals prefer installed current keys inside core, never renderer hints.
Only genuine absence permits retained published keys within the durable fifteen-minute
observation budget; exhaustion fails for retry. Keep sealed old frames and history. See the [sealing decision](../../../../.agents/notes/implemented/architecture/2026-10-27-e2ee-epoch-receive-barrier.md).

Authenticate all installed/candidate bindings as AAD and encrypt them in core payloads.
For new workspaces, `prepareDevice` signs local genesis only; call
`retainDevice(actualGenesis, prepared)` before network/CAS. Failed preparation calls
`discardDevice`, never deleting retained originals. Encrypt private keys on disk and
import nonextractable native handles; never persist Recovery secrets.
Hand custody to `@lody/e2ee-core` only through `desktopE2eePorts` (KeyProtector,
CandidateProtector, DeviceIdentity); keep the two protection purposes distinct.
Caller-owned recipient handles must remain within the custody owner's Scope:
WebCrypto provides no deterministic handle destruction or JS-string erasure.
Before shutdown, stop admission, drain native work and clear owned KEK bytes. Failed
opens preserve originals without deletion/migration. Recover interrupted rewrap only
from validated same-key wrappers under the native OS mutex; PID/age never proves
lock ownership and failure never generates replacement KEKs.

`services/e2ee-bootstrap.mts` commits immutable intent/signed genesis before retaining
device/epoch keys; return only after native reopen and core commitment verification.
Retries preserve original bytes/metadata. Incomplete writes, unknown outcomes or corruption
never replace/delete keys. SQLite owns the cross-process mutex; drain admitted native
work before release. This workflow has no network or plaintext data-plane activation.

The owning test uses synthetic safeStorage with real crypto, filesystem, and subprocesses; native keychain assurance requires an isolated platform run.

`e2ee.readIdentity` is an account-bound local read granting no renderer capability; preserve existing readers, release cold hosts before replying, and require a reader for `status`.

The recovery vault (`services/e2ee-recovery-vault.mts`) is enabled by default unless
main starts with `LODY_E2EE_RECOVERY_VAULT=off`. Main owns recovery file dialogs/bytes,
passkey ceremonies and Argon2id password derivation, writing files only to user-chosen
paths and returning outcomes or `e2ee_recovery_*` codes, never keys or file bytes.
Its account journal holds pins, summaries and intents only. Spec: [recovery vault](../../../../specs/e2ee/recovery-vault.md).

Team-member joining uses `services/e2ee-member-join.mts`: retain exact KeyPackages
and every signed admission before I/O. Unknown outcomes cannot replace them;
verify competing ledger bytes or a terminal server reservation before retirement.
New accounts replay genuine history from their independently retained genesis;
server labels never establish native identity. [Decision](../../../../.agents/notes/proposed/feature/2026-10-28-e2ee-team-joining-native.md).
Approval never awaits a key round; account pairing alone waits, bounded, on `firstPass`: `services/e2ee-key-delivery.mts`
owns later delivery and retries it on the shared backoff from a bounded main-owned due timer and due polls ([delivery](../../../../.agents/notes/proposed/feature/2026-10-28-e2ee-team-joining-native.md#key-delivery-after-admission)).

Removal erases `member_joins` and `personal_join_histories`. All three join installs
clear the removed marker only after verifying a different retained signing key.
Access-loss classification, refusal codes and dispatch confirmation follow the
[IPC rules](ipc/AGENTS.md#e2ee-access-loss).

## Companion windows

Renderer-opened `about:blank` companion windows (`companion-windows.ts`,
`detached-panel-windows.ts`, `today-windows.ts`) share single-use TTL-bounded
preparations (`companion-window-policy.ts`) and navigation/redirect/nested-popup
lockdown. Use `isOwnedCompanionWindow` (independent of live opener state) so
quit-unload confirmation skips owned companions and reload shortcuts ignore them;
use `CompanionWindowHandle.reveal()` for single-shot ready + timer cancellation.

`window-shortcuts.ts` owns per-window shortcut passthrough (detached browser
windows and docked preview focus), `before-input-event` routing, and
passthrough menu derivation (`toPassthroughMenuTemplate` strips conflicting
`accelerator` keys and replaces shortcut-bearing roles with role-free click
items because macOS ignores `registerAccelerator: false`). Keep `Cmd/Ctrl+W`,
app `Hide`/`Quit`, and `Edit` menu roles registered in passthrough mode, and
clear docked renderer focus on `closed`, `render-process-gone`, and main-frame
`did-start-navigation`.
