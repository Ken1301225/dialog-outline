# Detail Folding & Bullet Grouping Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade Dialog Outline with three tightly integrated improvements: (1) brief 1-sentence bullet summaries with concrete numbers/details folded behind a clickable `▸` triangle, (2) collapsible summary-named folders that group selected bullets while keeping every original bullet completely unchanged, and (3) end-to-end startup, payload, and interaction performance optimizations so opening and using the side pane feels instant.

**Architecture:** Extend `TodoItem`, `ConfirmItem`, and `ForkItem` with optional `detail`, `detailFolded`, and `groupId` fields, and add `groups?: ItemGroup[]` on `GoalCard` (preserving 100% backward compatibility with existing JSON boards). Offload large plan markdown bodies out of the board JSON into `.md` files with lazy `ui_read_plan` loading, cut `dist/app.html` roughly in half (~722 KB → ~360–380 KB) via `preact/compat` + `@modelcontextprotocol/ext-apps/app-with-deps` + zero-Zod UI schema, start the MCP handshake eagerly at module boot with `autoResize: false`, add mtime-keyed server caches + minified `server.mjs`, and enable optimistic UI mutations.

**Tech Stack:** TypeScript 5, Node.js 24, `@modelcontextprotocol/sdk`, `@modelcontextprotocol/ext-apps` (`/app-with-deps`), Zod 4 (server only), Preact (`preact` + `preact/compat`), Vite 8 + `vite-plugin-singlefile`, `esbuild` (`minify: true`), Vitest 5.

## Global Constraints

- Backward-compatible `schemaVersion: 1` JSON boards (`detail`, `detailFolded`, `groupId`, `groups`, `nextIds.group` all optional with safe defaults on load).
- Applies to all three sections: `todo`, `confirm`, and `fork`.
- Grouping MUST NEVER modify, rewrite, or delete any original bullet's `id`, `text`, `detail`, `done`, or `status`.
- Ungrouping restores all grouped bullets cleanly to top-level flat bullets with zero data loss.
- Both local UI grouping (with manual/default folder name) and **"Ask AI to Name & Group"** chat handoff + assistant `group_items` / `ungroup_items` tool operations are supported.
- Strict TDD: write failing tests first, verify RED, implement minimal clean code, verify GREEN, run `tsc --noEmit`, `npm run install:plugin`, `npm test`, refresh live MCP server, and push to `origin/main`.

---

### Task 1: Shared Schema & Formatter (`detail` + `ItemGroup`)

**Files:**
- Modify: `src/shared/types.ts`
- Modify: `src/shared/format.ts`
- Test: `tests/format.test.ts`

**Interfaces:**
- Produces in `src/shared/types.ts`:
  - `ItemInput = string | { text: string; detail?: string }`
  - `ItemGroup { id: string; kind: ItemKind; title: string; folded: boolean; createdAt: string; updatedAt: string }`
  - Optional `detail?: string`, `detailFolded?: boolean`, `groupId?: string` on `TodoItem`, `ConfirmItem`, `ForkItem`
  - Optional `groups?: ItemGroup[]` on `GoalCard`, optional `group?: number` on `ConversationBoard['nextIds']`
  - New `AgentOperation` variants: `group_items`, `update_group`, `ungroup_items`; `add_items` accepts `ItemInput[]` and optional `groupId?: string`; `update_item` accepts optional `detail?: string` and `groupId?: string | null`
  - New `UiAction` variants: `toggle_item_detail`, `group_items`, `rename_group`, `toggle_group_fold`, `ungroup_items`, `remove_from_group`; `add_item` accepts optional `detail?: string`, `groupId?: string`; `update_item` accepts optional `text?: string`, `detail?: string`
- Produces in `src/shared/format.ts`:
  - `formatBoardSummary(board)` displays folded `[detail: ...]` previews and groups bullets visually under `FOLDER [grp1, folded/open]: <title>` headers so the assistant sees exact folder/item IDs and never duplicates details.

- [ ] **Step 1: Write failing formatter tests in `tests/format.test.ts`**
  - Verify `formatBoardSummary` renders item `detail` annotations on TODO/CONFIRM/FORK and renders grouped items under their folder header (`FOLDER [grp1, folded]: ...`) while leaving ungrouped items top-level.
- [ ] **Step 2: Run `npx vitest run tests/format.test.ts` and verify RED**
- [ ] **Step 3: Update `src/shared/types.ts` and `src/shared/format.ts`**
- [ ] **Step 4: Run `npx vitest run tests/format.test.ts` and verify GREEN**

---

### Task 2: Board Store Transitions (`detail` Folding + Folder Grouping)

**Files:**
- Modify: `src/store/board-store.ts`
- Test: `tests/board-store.test.ts`

**Interfaces:**
- Consumes: updated `src/shared/types.ts`
- Produces in `src/store/board-store.ts`:
  - `add_items` / `add_item`: accepts `string | { text, detail? }`; sets `detailFolded: true` whenever `detail` is non-empty; supports optional `groupId` (validating it belongs to the same `goal` and `kind`).
  - `update_item`: supports updating `text` and/or `detail` (empty string clears `detail` and `detailFolded`) and moving into/out of a group (`groupId`).
  - `toggle_item_detail`: toggles `detailFolded` on a `todo` / `confirm` / `fork` item without polluting `pendingUserChanges`.
  - `group_items`: validates 1+ target item IDs in the same `kind` (rejecting `confirm.kind === 'plan'`), creates `ItemGroup` (`grp1`, `grp2`, ..., `folded: true` by default), moves selected items contiguously to the earliest selected item's index in original relative order, sets `item.groupId = group.id` **without changing any bullet's `id`, `text`, `detail`, `done`, or `status`**, and prunes any emptied prior groups.
  - `update_group` / `rename_group` / `toggle_group_fold`: updates folder title or fold state cleanly.
  - `ungroup_items`: clears `groupId` from all member bullets and removes the `ItemGroup`, leaving all original bullets intact in place.
  - `remove_from_group`: clears `groupId` on one item, repositions it right after the group block, and prunes empty groups.
  - Seamless compatibility helpers:
    - `promote_todo_to_confirm` carries `detail` (and `detailFolded: true`) to the promoted CONFIRM.
    - `create_plan_from_confirms` includes item `detail` in synthesized plan markdown and prunes any emptied CONFIRM folders.
    - `delete_item` / `remove_item` prune any emptied folders.
    - `merge_goals` preserves groups (remapping colliding group IDs) and inherits `detail` when deduplicating matching texts.
    - `reorder_item` keeps grouped items contiguous when reordering within a group or moving ungrouped items past a group.

- [ ] **Step 1: Write failing unit tests in `tests/board-store.test.ts`**
  - Test adding `{ text, detail }` across `todo`, `confirm`, `fork` (defaults `detailFolded: true`), toggling `detailFolded`, editing/clearing `detail`, and carrying `detail` across `promote_todo_to_confirm` and `create_plan_from_confirms`.
  - Test `group_items` across `todo`, `confirm`, `fork`: verifies original bullets (`id`, `text`, `detail`, `done`, `status`) are 100% unchanged, folder starts `folded: true` at earliest item's position, and `pendingUserChanges` records the UI group action.
  - Test `rename_group`, `toggle_group_fold`, `remove_from_group`, `ungroup_items`, auto-pruning when last member is deleted or turned into a Plan, and `merge_goals` preserving folders + details.
- [ ] **Step 2: Run `npx vitest run tests/board-store.test.ts` and verify RED**
- [ ] **Step 3: Implement all state transitions in `src/store/board-store.ts`**
- [ ] **Step 4: Run `npx vitest run tests/board-store.test.ts` and verify GREEN**

---

### Task 3: MCP Server Schemas & Agent Rules

**Files:**
- Modify: `src/server/mcp-server.ts`
- Modify: `plugin/rules/AGENTS.md`
- Test: `tests/mcp-server.test.ts`

**Interfaces:**
- Consumes: `src/store/board-store.ts`, `src/shared/types.ts`
- Produces:
  - Updated Zod schemas for `dialog_outline_sync` (`add_items` accepting `string | { text, detail? }` + `groupId?`, `update_item` accepting `detail?` + `groupId?`, plus `group_items`, `update_group`, `ungroup_items`) and `ui_mutate` (`add_item`, `update_item`, `toggle_item_detail`, `group_items`, `rename_group`, `toggle_group_fold`, `ungroup_items`, `remove_from_group`).
  - Updated `plugin/rules/AGENTS.md` instructing the assistant to:
    1. Keep every TODO/CONFIRM/FORK `text` as **one brief, scannable sentence**, placing concrete numbers, hyperparameters, formulas, file lists, and implementation specifics into `detail` so they stay neatly folded behind the `▸` triangle.
    2. Use `group_items` (summarizing a clear folder title without altering any original bullet) when grouping related bullets or responding to a user's **Ask AI to Name & Group** request.

- [ ] **Step 1: Add failing MCP round-trip tests in `tests/mcp-server.test.ts`**
  - Verify `dialog_outline_sync` accepts `{ text, detail }` items and `group_items` / `ungroup_items`.
  - Verify `ui_mutate` handles `toggle_item_detail`, `group_items`, `rename_group`, `toggle_group_fold`, `ungroup_items`, and `PreInvocation` hook surfaces user grouping actions.
- [ ] **Step 2: Run `npx vitest run tests/mcp-server.test.ts` and verify RED**
- [ ] **Step 3: Update `src/server/mcp-server.ts` and `plugin/rules/AGENTS.md`**
- [ ] **Step 4: Run `npx vitest run tests/mcp-server.test.ts` and verify GREEN**

---

### Task 4: Side-Pane React UI (Detail Triangle `▸` + Folder Grouping)

**Files:**
- Create: `src/ui/components/DetailBlock.tsx` (inline foldable detail preview & double-click textarea editor)
- Modify: `src/ui/components/ItemSection.tsx`
- Modify: `src/ui/components/GoalCard.tsx`
- Modify: `src/ui/App.tsx`
- Modify: `src/ui/styles.css`
- Modify: `README.md`

**UI Behavior:**
1. **Item `▸` Detail Triangle (`ItemSection.tsx` + `DetailBlock.tsx`)**:
   - Whenever an item has `detail`, display a clickable `▸`/`▾` triangle right next to the summary text.
   - Clicking `▸` calls `toggle_item_detail` to unfold/fold the indented `.item-detail-box` showing concrete numbers/details (`white-space: pre-wrap`).
   - Double-clicking the unfolded detail box opens an inline `<textarea>` (`Ctrl/Cmd+Enter` or blur saves via `update_item`, `Esc` cancels, `Clear` removes detail).
   - Adding a detail manually: in the `+ Add ...` input bar, provide an optional subtle `+ detail` toggle button (or allow `InlineEdit` to stay clean) so users can add summary + folded detail locally too.
   - Attaching (`📎`) or discussing (`💬`) any item includes both `text` and `detail` in the message/context while keeping the context pill label brief (`text` only).
2. **Collapsible Folder Grouping (`ItemSection.tsx` + `App.tsx`)**:
   - In every section header (`TODO`, `CONFIRM`, `FORK`), show a compact **`Group`** button whenever there are 2+ groupable (non-plan) items.
   - Clicking **`Group`** opens an inline `.group-builder` checklist (same lightweight pattern as `Make Plan`):
     - Check/uncheck which bullets to group (defaulting to ungrouped items unchecked or letting user quickly tick 2+ items, with `Select all` helper).
     - Folder title input (with an instant suggested fallback like the first selected bullet's short phrase).
     - Three buttons: **`Cancel`**, **`Group Locally`**, and **`Ask AI to Name & Group`** (when `canSendMessage` is true — sends the exact selected item IDs + summaries to chat asking the assistant to summarize a folder title and call `group_items` without changing any original bullets).
   - **Folder Card (`.item-group-card`)**:
     - Clickable header with `▸`/`▾` chevron, folder icon, double-click-to-rename title (`rename_group`), count badge (`(3)`, or `1/3` done for TODO folders), `📎` attach-whole-folder button, and `Ungroup` icon button (`ungroup_items`).
     - Expanded folder renders all original member bullets verbatim inside (preserving checkboxes, `▸` detail triangles, reorder controls, and all item actions, plus a subtle `Remove from folder` action on hover).

- [ ] **Step 1: Create `src/ui/components/DetailBlock.tsx` and update `ItemSection.tsx`, `GoalCard.tsx`, `App.tsx`, `styles.css`, `README.md`**
- [ ] **Step 2: Run `npx tsc --noEmit` and `npm run build`**
- [ ] **Step 3: Run full test suite (`npm test`) and verify all tests pass**

---

### Task 5: End-to-End Performance & Efficiency Optimizations

**Measured Baseline (profiled before changes):**
- `dist/app.html`: **722 KB** (`react-dom` 610 KB raw + `zod` v3/v4/50 locales 1,020 KB raw + `zod-to-json-schema` 53 KB), fetched and parsed fresh on every open because each MCP App iframe gets a unique uncached origin.
- `dist/server.mjs`: **1.41 MB** unminified; `resources/read` re-reads `app.html` from disk every time; every `dialog_outline_sync` and `ui_mutate` scans all conversation files for `listRecentConversations`.
- Real conversation board (`80de28d9-...json`): **28 KB**, of which **22 KB (78%)** is a single folded plan's inline `planContent` re-cloned and transmitted on every open and click.
- UI handshake waits for React mount + `useEffect`, runs `autoResize: true` (`ResizeObserver` forcing `height="max-content"` layout reflows even though `aux_pane` ignores reported size), and blocks every click on a full server round-trip.

**Files:**
- Modify: `package.json`, `vite.config.ts`, `scripts/build-server.mjs`
- Create: `src/ui/bridge.ts` (eager top-level `McpApp` boot + `autoResize: false` + 150 ms `ui_get_state` fallback)
- Modify: `src/store/persistence.ts` (mtime-keyed board & summary caches + `readPlanMarkdown`)
- Modify: `src/server/mcp-server.ts` (in-memory mtime-keyed `app.html` cache, lazy `recentConversations`, externalize `planContent` to `.md` files with short `planPreview` + app-only `ui_read_plan` tool)
- Modify: `src/ui/App.tsx`, `src/ui/components/GoalCard.tsx`, `src/ui/components/PlanViewer.tsx` (optimistic UI updates via `applyUiAction` with serialized queue & rollback, `memo` on `GoalCard`, isolated `NewGoalForm`, lazy `ui_read_plan` fetch)
- Test: `tests/bundle-csp.test.ts` (assert `dist/app.html` < 450 KB and `dist/server.mjs` < 900 KB), `tests/persistence.test.ts` (mtime cache invalidation), `tests/mcp-server.test.ts` (`ui_read_plan` lazy load & lightweight board payload)

- [ ] **Step 1: Add performance regression assertions to `tests/bundle-csp.test.ts`, `tests/persistence.test.ts`, and `tests/mcp-server.test.ts` and verify RED**
- [ ] **Step 2: Optimize server & persistence (`scripts/build-server.mjs` `minify: true`, RAM `app.html` cache, mtime-cached `BoardRepository`, lazy `recentConversations`, externalized plan bodies + `ui_read_plan`)**
- [ ] **Step 3: Optimize UI bundle & startup (`preact` + `preact/compat` Vite alias, `@modelcontextprotocol/ext-apps/app-with-deps`, zero-Zod `StandardSchemaV1` for `toggle-aux-pane`, eager `src/ui/bridge.ts` with `autoResize: false`, optimistic `applyUiAction` mutations, `memo` on `GoalCard`)**
- [ ] **Step 4: Run `npx tsc --noEmit`, `npm run build`, benchmark bundle sizes & latencies, and run `npm test` to verify GREEN**

---

### Task 6: Reinstall Locally, Refresh Live MCP Server & Push to GitHub

- [ ] **Step 1: Run `npm run install:plugin` and verify `~/.gemini/config/plugins/dialog-outline/` updates cleanly**
- [ ] **Step 2: Call Antigravity `RefreshMcpServers` for `dialog-outline_outline` and inspect live `dialog_outline_sync.json` schema**
- [ ] **Step 3: Commit all changes cleanly and push to `origin/main`**
