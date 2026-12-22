# Dialog Outline Plugin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and install the `dialog-outline` Antigravity MCP App plugin that renders collapsible per-conversation GOAL / TODO / CONFIRM / FORK cards in the side pane, auto-tracks planning discussions, and syncs manual UI edits back to the assistant.

**Architecture:** Single TypeScript repository (`/home/ken/.gemini/antigravity/scratch/dialog-outline`) with shared types across four clean units: pure state reducer (`src/store/board-store.ts`), atomic JSON persistence (`src/store/persistence.ts`), lifecycle sync hook (`src/hook/sync-hook.ts`), MCP server (`src/server/mcp-server.ts`), and single-file React MCP App UI (`src/ui/`). `esbuild` bundles `dist/server.mjs` and `dist/sync-hook.mjs` with zero runtime `node_modules`, Vite + `vite-plugin-singlefile` bundles `dist/app.html`, and `scripts/install-plugin.mjs` installs the complete bundle into `~/.gemini/config/plugins/dialog-outline/`.

**Tech Stack:** TypeScript 5, Node.js 24, `@modelcontextprotocol/sdk` (`^1.32.3`), `@modelcontextprotocol/ext-apps` (`^1.7.5`), `zod` (`^4.0.0`), React 19, Vite 8 + `@vitejs/plugin-react` + `vite-plugin-singlefile`, `esbuild`, Vitest 5.

## Global Constraints

- Plugin name: `dialog-outline`, Display Name: `Dialog Outline`, Version: `1.0.0`.
- Installed plugin path: `~/.gemini/config/plugins/dialog-outline/`.
- MCP server key: `outline` (namespaced `dialog-outline_outline`), invoked as `node ${PLUGIN_ROOT}/dist/server.mjs --data-dir=${PLUGIN_DATA}`.
- UI Resource URI: `ui://dialog-outline/app.html`, MIME: `text/html;profile=mcp-app`, `prefersBorder: false`, single-file HTML under 10 MiB with zero external script/style URLs (CSP compliant).
- Entrypoints: `aux_pane` only (`{"type": "aux_pane", "title": "Dialog Outline"}`); NO `global` left-sidebar entrypoint.
- Strict `conversationId` validation: `/^[a-zA-Z0-9_-]{1,128}$/`.
- Zero `localStorage` / `IndexedDB` usage in the UI; eager persistence via `ui_mutate` app-only tool.
- Strict fail-open in `hooks.json` (`sync-hook.mjs`); protojson camelCase output only.

---

### Task 1: Project Scaffolding & Shared Types/Formatters

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `.gitignore`
- Create: `src/shared/types.ts`, `src/shared/format.ts`
- Test: `tests/format.test.ts`

**Interfaces:**
- Produces:
  - `src/shared/types.ts`: `GoalStatus`, `ForkStatus`, `TodoItem`, `ConfirmItem`, `ForkItem`, `GoalCard`, `UserChangeEvent`, `ConversationBoard`, `ConversationSummary`, `AgentOperation`, `UiAction`, `BoardPayload`.
  - `src/shared/format.ts`: `formatBoardSummary(board: ConversationBoard): string`, `formatUserChangesNotice(board: ConversationBoard): string`.

- [ ] **Step 1: Create package config, TypeScript/Vite/Vitest configs, and install dependencies**
  - Create `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `.gitignore`.
  - Run `npm install` and verify exit code `0`.

- [ ] **Step 2: Write `src/shared/types.ts` with complete shared schema**
  - Define exact interfaces matching spec Section 4 & 5 (`ConversationBoard`, `GoalCard`, `TodoItem`, `ConfirmItem`, `ForkItem`, `AgentOperation`, `UiAction`, `BoardPayload`).

- [ ] **Step 3: Write failing tests in `tests/format.test.ts`**
  - Verify `formatBoardSummary` outputs empty-state text when `goals` is empty, renders active/done status, folded state, parent lineage, and TODO/CONFIRM/FORK IDs + texts.
  - Verify `formatUserChangesNotice` formats `pendingUserChanges` into a single concise `[Dialog Outline]` notice and returns `""` when empty.

- [ ] **Step 4: Run `npx vitest run tests/format.test.ts` and verify RED failure**

- [ ] **Step 5: Implement `src/shared/format.ts`**

- [ ] **Step 6: Run `npx vitest run tests/format.test.ts` and verify GREEN**

- [ ] **Step 7: Commit Task 1**

---

### Task 2: Board Store (Pure State Transitions & Auto-Folding)

**Files:**
- Create: `src/store/board-store.ts`
- Test: `tests/board-store.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`
- Produces:
  - `createEmptyBoard(conversationId: string, now?: string): ConversationBoard`
  - `applyAgentOperations(board: ConversationBoard, operations: AgentOperation[], now?: string): ConversationBoard`
  - `applyUiAction(board: ConversationBoard, action: UiAction, now?: string): ConversationBoard`
  - `markAgentSeen(board: ConversationBoard): ConversationBoard`

- [ ] **Step 1: Write failing tests in `tests/board-store.test.ts`**
  - Cover:
    1. `start_goal` creates active unfolded GOAL and auto-folds previous cards.
    2. `update_goal` with `status: 'done'` auto-folds card and updates `activeGoalId`.
    3. Reopening a `'done'` goal folds other cards, unfolds itself, and sets `activeGoalId`.
    4. Manual `toggle_fold` flips only target card's `folded` without changing status; `fold_all` and `unfold_active` work accurately.
    5. `delete_goal` removes goal, updates `activeGoalId`, and resets any fork pointing to it back to `open`.
    6. `add_items` appends todos/confirms/forks with sequential IDs (`t1`, `c1`, `f1`) and deduplicates case-insensitively.
    7. `update_item` and `remove_item` mutate/delete target items cleanly.
    8. `promote_fork` creates child GOAL (`parentGoalId`, `originForkId`), auto-folds parent, marks fork `promoted`, and is idempotent on re-promote.
    9. `promote_todo_to_confirm` checks off TODO and appends deduplicated CONFIRM.
    10. Missing active goal when omitting `goalId` throws explicit error without partial mutations (atomic batching).
    11. `applyUiAction` increments `revision` and records `pendingUserChanges` (capped at 20); `applyAgentOperations` advances `lastAgentSeenRevision` and clears `pendingUserChanges`.

- [ ] **Step 2: Run `npx vitest run tests/board-store.test.ts` and verify RED failure**

- [ ] **Step 3: Implement `src/store/board-store.ts`**

- [ ] **Step 4: Run `npx vitest run tests/board-store.test.ts` and verify GREEN**

- [ ] **Step 5: Commit Task 2**

---

### Task 3: Atomic Persistence & Active Session Tracking

**Files:**
- Create: `src/store/persistence.ts`
- Test: `tests/persistence.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `createEmptyBoard` from `src/store/board-store.ts`
- Produces:
  - `validateConversationId(raw: string): string`
  - `BoardRepository` class with:
    - `constructor(dataDir: string)`
    - `loadBoard(conversationId: string): ConversationBoard`
    - `boardExists(conversationId: string): boolean`
    - `saveBoard(board: ConversationBoard): void`
    - `recordActiveSession(conversationId: string, now?: string): void`
    - `getActiveSessionId(): string | null`
    - `listRecentConversations(limit?: number): ConversationSummary[]`
    - `resolveConversationId(explicitId?: string): { conversationId: string; resolvedFromFallback: boolean }`

- [ ] **Step 1: Write failing tests in `tests/persistence.test.ts`**
  - Cover:
    1. `validateConversationId` accepts UUIDs/alphanumeric/dash/underscore and rejects empty, `../`, `/`, `\`, dots, >128 chars.
    2. `saveBoard` + `loadBoard` round-trip atomically (no leftover `.tmp.` files).
    3. Corrupt JSON file is backed up to `*.corrupt.*` and returns a clean empty board.
    4. `recordActiveSession` + `getActiveSessionId` + `resolveConversationId` fallback ordering.
    5. `listRecentConversations` returns conversations sorted newest-first with active goal title and counts.

- [ ] **Step 2: Run `npx vitest run tests/persistence.test.ts` and verify RED failure**

- [ ] **Step 3: Implement `src/store/persistence.ts`**

- [ ] **Step 4: Run `npx vitest run tests/persistence.test.ts` and verify GREEN**

- [ ] **Step 5: Commit Task 3**

---

### Task 4: Lightweight Sync Hook (`SessionStart` & `PreInvocation`)

**Files:**
- Create: `src/hook/sync-hook.ts`
- Test: `tests/sync-hook.test.ts`

**Interfaces:**
- Consumes: `BoardRepository` (`src/store/persistence.ts`), `markAgentSeen` (`src/store/board-store.ts`), `formatUserChangesNotice` (`src/shared/format.ts`)
- Produces:
  - `handleHookEvent(input: HookInput, dataDir: string): HookOutput`
  - Executable CLI entry reading stdin JSON and printing strict protojson camelCase JSON to stdout (strict fail-open returning `{}`).

- [ ] **Step 1: Write failing tests in `tests/sync-hook.test.ts`**
  - Cover:
    1. `SessionStart` records `conversationId` in `active_session.json` and returns `{}`.
    2. `PreInvocation` (`invocationNum: 0`) updates `active_session.json`, injects `injectSteps` with `systemMessage.systemMessage` when `pendingUserChanges` exist, marks seen, and returns `{}` on second call (idempotent).
    3. `PreInvocation` (`invocationNum: 1`) immediately returns `{}` without consuming `pendingUserChanges`.
    4. Invalid JSON / missing `dataDir` / invalid `conversationId` fails open with `{}`.

- [ ] **Step 2: Run `npx vitest run tests/sync-hook.test.ts` and verify RED failure**

- [ ] **Step 3: Implement `src/hook/sync-hook.ts`**

- [ ] **Step 4: Run `npx vitest run tests/sync-hook.test.ts` and verify GREEN**

- [ ] **Step 5: Commit Task 4**

---

### Task 5: MCP Server & Integration Tests

**Files:**
- Create: `src/server/mcp-server.ts`, `src/server/index.ts`
- Test: `tests/mcp-server.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `src/shared/format.ts`, `src/store/board-store.ts`, `src/store/persistence.ts`
- Produces:
  - `createDialogOutlineServer(options: { dataDir: string; htmlPath: string }): McpServer`
  - CLI entrypoint `src/server/index.ts` parsing `--data-dir=...` and connecting `StdioServerTransport`.
  - Tools: `dialog_outline_sync` (`aux_pane` entrypoint), `dialog_outline_read`, `ui_get_state` (`visibility: ["app"]`), `ui_mutate` (`visibility: ["app"]`).
  - Resource: `ui://dialog-outline/app.html` (`text/html;profile=mcp-app`, `prefersBorder: false`).

- [ ] **Step 1: Write failing integration tests in `tests/mcp-server.test.ts`**
  - Connect MCP `Client` via `InMemoryTransport.createLinkedPair()` to `createDialogOutlineServer`.
  - Verify `listTools()` metadata:
    - `dialog_outline_sync` has `_meta.ui.resourceUri === 'ui://dialog-outline/app.html'` and `_meta['com.google.antigravity/ui'].entrypoints` has ONLY `aux_pane` titled `'Dialog Outline'` (no `global`).
    - `dialog_outline_read` has no `ui` metadata.
    - `ui_get_state` and `ui_mutate` have `_meta.ui.visibility` equal to `['app']`.
  - Verify `readResource({ uri: 'ui://dialog-outline/app.html' })` returns `text/html;profile=mcp-app` and HTML content.
  - Verify `dialog_outline_sync({})` succeeds on empty args.
  - Verify full round-trip: `SessionStart` hook → `dialog_outline_sync` (`start_goal` + `add_items`) → `ui_mutate` (`toggle_todo`, `promote_fork`) → `PreInvocation` hook surfaces user changes → `dialog_outline_read` sees updated board.

- [ ] **Step 2: Run `npx vitest run tests/mcp-server.test.ts` and verify RED failure**

- [ ] **Step 3: Implement `src/server/mcp-server.ts` and `src/server/index.ts`**

- [ ] **Step 4: Run `npx vitest run tests/mcp-server.test.ts` and verify GREEN**

- [ ] **Step 5: Commit Task 5**

---

### Task 6: Side-Pane React MCP App UI, Plugin Bundle & Live Install Verification

**Files:**
- Create: `src/ui/index.html`, `src/ui/styles.css`, `src/ui/main.tsx`, `src/ui/App.tsx`, `src/ui/components/InlineEdit.tsx`, `src/ui/components/ItemSection.tsx`, `src/ui/components/GoalCard.tsx`
- Create: `plugin/plugin.json`, `plugin/mcp_config.json`, `plugin/hooks.json`, `plugin/rules/AGENTS.md`, `plugin/assets/logo.svg`
- Create: `scripts/build-server.mjs`, `scripts/install-plugin.mjs`
- Create: `tests/bundle-csp.test.ts`

**Interfaces:**
- Consumes: `src/shared/types.ts`, `@modelcontextprotocol/ext-apps`, React 19
- Produces:
  - Single-file CSP-compliant `dist/app.html`
  - Standalone `dist/server.mjs` and `dist/sync-hook.mjs`
  - Installed plugin at `~/.gemini/config/plugins/dialog-outline/`

- [ ] **Step 1: Build React MCP App UI components (`src/ui/*`)**
  - Implement MCP App SDK `App` connection, `ontoolinput`/`ontoolresult`/`onhostcontextchanged` registered before `connect()`, host theme variable binding, capability-gated `sendMessage` and `updateModelContext`, sticky attached-context bar under header, folded/expanded GOAL cards, inline editing, TODO checkoff + `→✓` promote to CONFIRM, FORK `↗` Branch & Discuss + quiet `↳` Branch, and optimistic rollback on errors.

- [ ] **Step 2: Create plugin manifest files (`plugin/*`) and build/install scripts (`scripts/*`)**
  - High-contrast 128×128 transparent-background SVG logo (`plugin/assets/logo.svg`) with ~10% padding.
  - Always-on `plugin/rules/AGENTS.md`, `plugin/plugin.json`, `plugin/mcp_config.json`, `plugin/hooks.json`.
  - `scripts/build-server.mjs` (bundles `server.mjs` and `sync-hook.mjs` via `esbuild`).
  - `scripts/install-plugin.mjs` (copies manifest + dist bundle into `~/.gemini/config/plugins/dialog-outline/`).

- [ ] **Step 3: Write `tests/bundle-csp.test.ts` verifying built artifacts**
  - Verifies `dist/app.html` exists, is <10 MiB, has zero external `http(s)://` `<script src>` / `<link href>`, and `dist/server.mjs` + `dist/sync-hook.mjs` run cleanly as standalone Node processes outside `node_modules`.

- [ ] **Step 4: Run full build (`npm run build`), full test suite (`npm test`), and typecheck (`npx tsc --noEmit`)**

- [ ] **Step 5: Install plugin (`npm run install:plugin`) and verify live discovery with Antigravity**
  - Run `GetAllPlugins` RPC (filtered with `jq`) to confirm `dialog-outline` appears with `rules/AGENTS.md`, `hooks: true`, and `mcp: ["outline"]` (or `"dialog-outline_outline"`).
  - Trigger `RefreshMcpServers` for `dialog-outline_outline` and smoke-test the installed binary.

- [ ] **Step 6: Final git commit & verification check**
