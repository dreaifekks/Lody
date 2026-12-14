# `@lody/components` contributor guidelines

`CLAUDE.md` is a symlink to this file. Edit `AGENTS.md` only.
Root `AGENTS.md` also applies.

Shared React UI serves browser-shaped, Electron and responsive mobile hosts. Read:
[.agents/docs/components-package.md](../../.agents/docs/components-package.md).

Migration rationale: [Tailwind to StyleX](../../.agents/notes/implemented/architecture/2026-10-22-tailwind-to-stylex-migration.md).

## General rules

Internal extension UI and discovery require Developer mode and the Internal extensions Beta opt-in; this gate neither authorizes daemon execution nor erases persisted resources.

- Native shells never emit `$pageview`/`$pageleave`; browser tracking stays enabled.
  Mention-fetch failures reach consumers, never analytics. Use `app/active` for
  authenticated readiness, never duplicate `onboarding/account_ready`.
- Text is unselectable by default on every host. Mark reading containers
  `data-text-selectable`, not `select-text`, which skips descendants
  ([text selection](../../.agents/docs/components-package.md#text-selection)).
- Regenerate TanStack routes after changing route files.
- Use `pnpm --filter @lody/components dev` to generate and format the route tree
  with Oxfmt before CI compares it with the committed file.
- Add Storybook coverage for new presentational components and meaningful states.
- All user-visible copy must go through i18n.
- Compact number units (K/M/B vs 万/亿) follow the product language via
  `toIntlLocaleOrEn` / `formatCompactNumber`, never the host OS locale.
- Use `@lody/ui` controls without visual `className` overrides.
  Follow the [legacy primitive rules](src/ui/AGENTS.md).
- New/reworked product styling uses StyleX, never Tailwind. Use `src/style/` or
  `@lody/ui/tokens/*.stylex` for colour/shadow/radius/space, component `stylex.create`
  for styles and the area's `surface.ts` for shared styles. Copy following
  `--ui-font-size` uses `em`. Use `@lody/ui` materials: raised cards/controls, one
  recessed value well and one ruled card for a record list.
- `PlatformContext` intentionally has no default. Cloud-shaped component tests use
  `tests/test-platform.tsx`'s `TestCloudPlatformProvider`; plain-module tests install
  and remove the exact platform port they need.
- Shared UI accesses optional hosted operations only through descriptors in
  `src/lib/cloud-api-operations.ts` and `@lody/platform/react`. Never import generated
  backend declarations or call a hosted database directly.
- Protected RPC requires actual host capabilities and live operation admission;
  its presence never permits ordinary RPC, unsupported controls or execution.
  Control-page readers close their captured account/reader, including cold opens,
  and retain incomplete owners until actual close before reusing that binding.
  Electron counts unlabeled readers per window and workspace, so the control page
  and RuntimeProvider each release one settled acquisition exactly once.
- Encrypted visible indexes add other members' machines only from the host's verified
  sharing view (`useEncryptedSharedMachines`), never server machine tables. Keep them out
  of Convex-authorized probes; automatic writers and machine-RPC surfaces use
  `withoutEncryptedSharedMachines`. [Decision](../../.agents/notes/proposed/architecture/2026-10-28-e2ee-machine-sharing.md#member-visibility-a4).
- Session read grants never expand execution indexes. Both modes default to
  private; E2EE hides only the interface, retaining content keys.
- A descriptor marked `public` can run before authentication and must expose only an
  intentionally public or narrowly token-scoped DTO.
- Renderer and worker builds that cannot use native top-level await must use
  `vite-top-level-await-fixed.ts`. Do not bypass its audited-version assertion.
- Keep accidental weight out of the test module graph: Vitest 5.0.2 reuses safe
  graphs and disk transforms; module-mocked and long-lived owners stay isolated. Do not re-export a heavy leaf from
  `src/ui/index.ts`, deep-import `date-fns/locale/<tag>` rather than the barrel,
  and keep the icon-asset `new URL` glob alone in
  `src/components/icons/file-icons/asset-url.ts` so the test alias can replace
  it. Rationale and measurements:
  [module graph note](../../.agents/notes/implemented/testing/2026-09-10-components-test-module-graph.md).
- `vitest.config.ts` deliberately omits `vite-plugin-top-level-await` and
  `vite-tsconfig-paths`; `vite.config.ts` keeps both because the product bundle
  needs them. The plugin reads `tsconfig.vite.json`; keep the type-only React
  mappings from `tsconfig.json` out of the runtime resolver. Run the suite with
  `NODE_ENV=test` — a `production` value resolves React to a build without `act`.
- `next-themes` owns system theme state, persistence and browser tracking.
  Lody owns preview state, fixed VS Code themes and committed-theme host bridges:
  Electron uses `app.setStartupThemeSource`; native mobile implements
  `window.__LODY_STARTUP_THEME__.persist` from its storage (typed here like
  `LodyLiveActivityBridge`). Never send previews to startup painters.
  `lib/boot-shell-script.ts` applies the renderer's initial class before parse.
- Never `@source`-scan third-party libraries in `src/style/index.css`.
  Keep `#root` off `<body>`'s tail with `lib/body-tail-sentinel.ts`, mounted by
  `routes/__root.tsx`. See the [portal restyle note](../../.agents/notes/implemented/bug-fix/2026-09-23-portal-full-restyle.md).
- Sidebar session-row lists use `SIDEBAR_ROW_LIST_CLASS` (`content-visibility: auto`,
  which also applies paint containment): a row must draw inside its own box (inset
  focus rings; connectors inside the leading slot). Recursive GitHub trees go through
  `lib/repo-file-paths-cache.ts`, never a direct `githubFetchFilePaths` per search.
- Layout components never subscribe to high-frequency atoms (presence/clock/all
  sessions). Put these hooks in a non-rendering leaf such as `LodyLiveActivityHost`;
  read sidebar navigation state at key time. Memoized rows retain unchanged item/
  live-status identity and receive selection-independent handlers.

- Conversation/sidebar contexts keep stable callbacks and content-keyed sets.
  Surrounding `AnimatePresence` uses `presenceAffectsLayout={false}` unless it drives
  `layout` animations.

- Dark-theme brightness ceiling (`vscode-theme-css.ts`): every text foreground token is
  held at the interface ceiling (13:1 on the canvas); only prose (`text-reading`,
  14.6:1), `text-foreground-strong` (headings, bold), the selected sidebar row and the
  active tab go above it. Unselected sidebar text uses `text-sidebar-row-foreground`. Never hard-code
  white text on theme surfaces. Hover changes a row's fill, never its text color.
- Before changing sidebar group labels or project, repo and conversation row typography,
  read [sidebar rules](src/components/AGENTS.md#sidebar-and-session-rows).
- `@lody/ui` colours come from the VS Code theme: `theme-provider.tsx` puts
  `lib/vscode-theme/lody-ui-palette.stylex.ts` on the root in the resolved mode. Override
  its tokens there with `createTheme`, never with Tailwind classes on package parts.
- Conversation rows import `Tooltip`, `Popover` and `ContextMenu` from
  `ui/armed-overlays.tsx`, not `@lody/ui`. Unarmed `useInteractionArm` renders only
  triggers until hover/focus; owner-opened overlays still mount. Return arming
  focus to the same trigger and never commit arming inside a press.

- Markdown code blocks tokenize in `lib/markdown-highlight.worker.ts`; the main thread
  keeps only cache hits and the no-worker fallback. Builds without an `es` worker format
  alias `@/lib/markdown-highlight-worker` to a null shim (see site-docs).

## Rules shared by callers

- Original local files carry machine/path metadata directly; generated bytes use host preparation. Local reads authorize the payload path without registry lookup or inheritance.
- On-demand Code Collab (`acquireFileIndex: false` + `codeCollabOnDemandQueries`) skips `:fi:` Flock sync, bootstraps roots via `listDir('.')`, isolates multi-root failures with `Promise.allSettled`, keeps one provider across Flock updates, and falls back on legacy daemons.

Before changing crash recovery, diagnostics, machine access, localStorage cache keys, file preview,
Code Collab, file/diff caches, or Electron IPC typing, read the corresponding section
of [src/lib/AGENTS.md](src/lib/AGENTS.md). These contracts bind all UI, hooks, and
provider callers, not only files under `lib/`. Recovery must preserve auth/preferences
at cache-clear level; local file routes must never silently fall back to cloud.

## Scoped rules

- Product surfaces, sidebar session rows, local projects:
  [src/components/AGENTS.md](src/components/AGENTS.md).
- Shared primitives, emoji picker, field colors, diff viewer:
  [src/ui/AGENTS.md](src/ui/AGENTS.md).
- Hooks: [src/hooks/AGENTS.md](src/hooks/AGENTS.md). Workspace runtime, transports, and
  presence: [src/providers/AGENTS.md](src/providers/AGENTS.md).
- Sessions, mobile, chat, mentions, onboarding, and settings each own an
  `AGENTS.md` under `src/components/`. Commands and shortcuts:
  [src/lib/commands/AGENTS.md](src/lib/commands/AGENTS.md).
