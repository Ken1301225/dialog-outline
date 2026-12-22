# Dialog Outline — Antigravity Plugin Design Specification

Date: 2026-12-22
Status: Approved Design (Pending Spec Review)
Source Repo: `/home/ken/.gemini/antigravity/scratch/dialog-outline`
Installed Plugin Path: `~/.gemini/config/plugins/dialog-outline`

## 1. Problem & Purpose

During multi-turn planning, brainstorming, and design chats in Antigravity, key threads easily get buried in long scrollback: open questions that need follow-up, consensus decisions already reached, and concurrent alternative ideas worth revisiting later.

**Dialog Outline** (`dialog-outline`) is a native Antigravity MCP App plugin that renders a live, collapsible outline panel in the **side pane** (`aux_pane`) alongside the conversation. Each topic being designed appears as a **GOAL** card containing three structured sections:

1. **GOAL** (card title): What is currently being designed or planned.
2. **TODO**: Questions or tasks discovered that should be checked in the following chat.
3. **CONFIRM**: Consensus decisions reached for this idea.
4. **FORK**: Concurrent or alternative ideas branching from the current topic.

GOAL cards automatically fold when a new idea starts or when discussion on an idea finishes, keeping the side pane focused while preserving full history for the conversation.

## 2. Scope & Non-Goals

### In Scope
- Side pane (`aux_pane`) UI only, scoped per conversation.
- Automatic tracking during planning/design discussions via an always-on plugin rule (`rules/AGENTS.md`), remaining inactive on simple one-off questions or quick tasks.
- Full inline manual editing in the side pane (add, rename, edit, delete, fold/unfold, check off TODOs, mark GOAL done/reopen, promote TODO to CONFIRM, promote FORK to active GOAL).
- Native MCP App chat integration (`sendMessage` and `updateModelContext`) with capability gating.
- Lightweight lifecycle hook (`hooks.json`) that records the active `conversationId` and notifies the assistant of manual UI edits between turns so user edits and AI updates never clobber each other.
- Persistent per-conversation JSON storage under `${PLUGIN_DATA}`.

### Out of Scope (Non-Goals)
- Left sidebar (`global`) archive view (explicitly excluded to keep the left sidebar clean).
- Cross-conversation shared board (each conversation owns its own stack of GOAL cards).
- Cloud sync, multi-user collaboration, or external database backends.

## 3. Architecture & File Layout

The plugin uses a single TypeScript codebase so the MCP server, persistence store, hook script, and React side-pane UI share strict data types.

### Source Repository Layout (`/home/ken/.gemini/antigravity/scratch/dialog-outline`)
```text
dialog-outline/
├── docs/superpowers/specs/
│   └── 2026-12-22-dialog-outline-design.md
├── package.json
├── tsconfig.json
├── vite.config.ts               # Bundles UI into single-file dist/app.html
├── tsup.config.ts               # Bundles server & hook into ESM/CJS under dist/
├── plugin/                      # Static Antigravity plugin manifest files
│   ├── plugin.json
│   ├── mcp_config.json
│   ├── hooks.json
│   ├── assets/logo.svg
│   └── rules/AGENTS.md
├── src/
│   ├── shared/
│   │   ├── types.ts             # Shared data model, operations, UI actions
│   │   └── format.ts            # Compact text summaries for model & hook output
│   ├── store/
│   │   ├── board-store.ts       # Pure state transitions (auto-fold, promote, dedupe)
│   │   └── persistence.ts       # Atomic JSON file I/O, active session tracking
│   ├── server/
│   │   ├── index.ts             # CLI entry (--data-dir) & stdio MCP server startup
│   │   └── mcp-server.ts        # Tool/resource registration & request handlers
│   ├── hook/
│   │   └── sync-hook.ts         # SessionStart & PreInvocation stdin/stdout handler
│   └── ui/
│       ├── index.html
│       ├── main.tsx             # MCP Apps SDK handshake & host theme binding
│       ├── App.tsx              # Header, attached pills bar, card list, switcher
│       ├── components/
│       │   ├── GoalCard.tsx     # Folded header + expanded GOAL container
│       │   ├── ItemSection.tsx  # Reusable TODO / CONFIRM / FORK section
│       │   └── InlineEdit.tsx   # Click-to-edit text input
│       └── styles.css           # Theme-aware styles using Antigravity CSS vars
├── scripts/
│   └── install-plugin.mjs       # Builds and copies bundle to ~/.gemini/config/plugins/dialog-outline
└── tests/
    ├── board-store.test.ts
    ├── persistence.test.ts
    ├── sync-hook.test.ts
    └── mcp-server.test.ts
```

### Installed Plugin Layout (`~/.gemini/config/plugins/dialog-outline`)
```text
~/.gemini/config/plugins/dialog-outline/
├── plugin.json
├── mcp_config.json
├── hooks.json
├── assets/logo.svg
├── rules/AGENTS.md
└── dist/
    ├── server.mjs               # Standalone bundled MCP server (no node_modules needed at runtime)
    ├── sync-hook.mjs            # Standalone bundled hook script
    └── app.html                 # Single-file CSP-compliant MCP App HTML
```

Bundling `server.mjs` and `sync-hook.mjs` as self-contained ESM files means the installed plugin directory has zero runtime `node_modules` dependency and starts in milliseconds using Node.js.

### Plugin Manifest Files

**`plugin.json`**:
```json
{
  "name": "dialog-outline",
  "displayName": "Dialog Outline",
  "version": "1.0.0",
  "description": "Live side-pane outline for planning and design chats, organizing GOAL, TODO, CONFIRM, and FORK threads with auto-folding cards.",
  "logo": "assets/logo.svg",
  "suggestedPrompts": [
    "Let's design a feature together and track GOAL, TODO, CONFIRM, and FORK in Dialog Outline",
    "Open Dialog Outline to review our current design decisions and open TODOs",
    "Brainstorm architecture options and capture alternative branches as FORKs"
  ]
}
```

**`mcp_config.json`**:
```json
{
  "mcpServers": {
    "outline": {
      "command": "node",
      "args": ["${PLUGIN_ROOT}/dist/server.mjs", "--data-dir=${PLUGIN_DATA}"]
    }
  }
}
```
Antigravity namespaces this server as `dialog-outline_outline`.

**`hooks.json`**:
```json
{
  "dialog-outline-sync": {
    "SessionStart": [
      {
        "type": "command",
        "command": "node ./dist/sync-hook.mjs",
        "timeout": 5
      }
    ],
    "PreInvocation": [
      {
        "type": "command",
        "command": "node ./dist/sync-hook.mjs",
        "timeout": 5
      }
    ]
  }
}
```
Note: Antigravity runs plugin command hooks with `cwd` set to the plugin root and provides `PLUGIN_ROOT` and `PLUGIN_DATA` as environment variables.

## 4. Data Model & State Transitions

### Schema (`src/shared/types.ts`)

```ts
export type GoalStatus = 'active' | 'done';
export type ForkStatus = 'open' | 'promoted' | 'dismissed';

export interface TodoItem {
  id: string;        // Short stable ID within board: "t1", "t2", ...
  text: string;
  done: boolean;
  updatedAt: string;
}

export interface ConfirmItem {
  id: string;        // "c1", "c2", ...
  text: string;
  updatedAt: string;
}

export interface ForkItem {
  id: string;        // "f1", "f2", ...
  text: string;
  status: ForkStatus;
  promotedGoalId?: string;
  updatedAt: string;
}

export interface GoalCard {
  id: string;        // "g1", "g2", ...
  title: string;
  status: GoalStatus;
  folded: boolean;
  parentGoalId?: string;
  originForkId?: string;
  todos: TodoItem[];
  confirms: ConfirmItem[];
  forks: ForkItem[];
  createdAt: string;
  updatedAt: string;
}

export interface UserChangeEvent {
  revision: number;
  summary: string;   // Concise 1-line description of manual UI edit
  at: string;
}

export interface ConversationBoard {
  schemaVersion: 1;
  conversationId: string;
  revision: number;
  lastAgentSeenRevision: number;
  pendingUserChanges: UserChangeEvent[];
  nextIds: { goal: number; todo: number; confirm: number; fork: number };
  activeGoalId: string | null;
  goals: GoalCard[];
  updatedAt: string;
}
```

### Auto-Fold & State Rules (`src/store/board-store.ts`)

1. **Starting a new GOAL** (`start_goal` or UI `create_goal`):
   - Sets `folded = true` on all existing cards in `board.goals`.
   - Creates the new `GoalCard` with `status: 'active'`, `folded: false`.
   - Appends the card and sets `board.activeGoalId = newGoal.id`.
2. **Finishing a GOAL** (`status` transitions to `'done'`):
   - Automatically sets `folded = true`.
   - If the finished goal was `activeGoalId`, updates `activeGoalId` to the most recent remaining `'active'` goal (or `null` if none).
3. **Reopening a GOAL** (`status` transitions from `'done'` to `'active'`):
   - Folds all other cards, sets this card's `status = 'active'` and `folded = false`, and sets `board.activeGoalId = goal.id`.
4. **Manual fold/unfold toggle & bulk fold**:
   - Clicking a card header flips `goal.folded` without altering `goal.status` or other cards.
   - `fold_all` sets `folded = true` on every card; `unfold_active` unfolds `activeGoalId` (or the latest card if none is active) while keeping others folded.
5. **Deleting a GOAL** (`delete_goal`):
   - Removes the goal card. If it was `activeGoalId`, falls back to the most recent remaining `'active'` goal (or `null` if none). If another goal's fork had `promotedGoalId` pointing to the deleted goal, resets that fork to `status: 'open'` and clears `promotedGoalId`.
6. **Promoting a FORK to a GOAL** (`promote_fork`):
   - If the fork already has a valid `promotedGoalId` pointing to an existing goal, simply unfolds that existing goal (folding others) and activates it instead of creating a duplicate.
   - Otherwise, creates a new active `GoalCard` (title defaults to `newGoalTitle ?? fork.text`) with `parentGoalId = sourceGoal.id` and `originForkId = fork.id`, folds all other cards, marks `fork.status = 'promoted'` and `fork.promotedGoalId = newGoal.id`, and sets `activeGoalId = newGoal.id`.
7. **Promoting a TODO to a CONFIRM** (UI `promote_todo_to_confirm`):
   - Marks `todo.done = true` and adds `todo.text` (or edited confirmation text) to the same goal's `confirms[]` if not already present (case-insensitive trimmed dedupe).
8. **Item deduplication**:
   - `add_items` skips items whose trimmed lowercase `text` already exists in the same section of that goal, preventing duplicate spam if the assistant repeats an item.
9. **Pending user change log**:
   - Every UI mutation (`source: 'user'`) increments `revision` and appends a concise `UserChangeEvent` (capped at the most recent 20 events).
   - Every agent mutation or read (`source: 'agent'`) advances `lastAgentSeenRevision = board.revision` and clears `pendingUserChanges`.
10. **Missing target goal**:
   - Operations that omit `goalId` target `board.activeGoalId` (including a goal created by an earlier `start_goal` or `promote_fork` in the same batch). If no active goal exists, the batch aborts without partial writes and returns an explicit error instructing the caller to run `start_goal` first.

### Persistence (`src/store/persistence.ts`)

- Storage root: `--data-dir` CLI arg (from `${PLUGIN_DATA}`), falling back to `$PLUGIN_DATA` env var or `~/.gemini/config/plugin-data/dialog-outline`.
- Files:
  - `<dataDir>/active_session.json`: `{ latestConversationId: string, updatedAt: string }`
  - `<dataDir>/conversations/<sanitizedConversationId>.json`: serialized `ConversationBoard`
- `conversationId` validation: `validateConversationId(raw)` trims input and strictly requires `/^[a-zA-Z0-9_-]{1,128}$/`. Any invalid string (empty, containing `/`, `\`, `..`, or other disallowed characters) is rejected with an explicit error so path traversal is impossible.
- Atomic writes: write to `<target>.tmp.<pid>.<rand>` then `fs.renameSync` to `<target>`.
- Corrupt JSON recovery: if reading a board file throws `SyntaxError`, rename the broken file to `<file>.corrupt.<timestamp>` and return a clean empty board.

## 5. MCP Server Contract (`src/server/mcp-server.ts`)

### UI Resource
- **URI**: `ui://dialog-outline/app.html`
- **MIME type**: `text/html;profile=mcp-app`
- **Metadata**: `{ "ui": { "prefersBorder": false } }`
- **Loading**: reads `process.env.DIALOG_OUTLINE_APP_HTML` if set, otherwise reads bundled `dist/app.html` relative to `server.mjs`.

### Model-Facing Tools

#### 1. `dialog_outline_sync`
- **Metadata**:
  ```json
  {
    "ui": { "resourceUri": "ui://dialog-outline/app.html" },
    "com.google.antigravity/ui": {
      "entrypoints": [
        { "type": "aux_pane", "title": "Dialog Outline" }
      ]
    }
  }
  ```
- **Input Schema** (all fields optional so Antigravity's `{}` entrypoint launch works):
  - `conversationId?: string` — current conversation ID. If omitted, resolves from `active_session.json` (or creates a fallback `"default"` board if none exists yet).
  - `operations?: AgentOperation[]` — ordered batch applied atomically:
    - `{ type: "start_goal", title: string }`
    - `{ type: "update_goal", goalId?: string, title?: string, status?: "active" | "done", folded?: boolean }`
    - `{ type: "add_items", goalId?: string, todos?: string[], confirms?: string[], forks?: string[] }`
    - `{ type: "update_item", goalId?: string, kind: "todo" | "confirm" | "fork", itemId: string, text?: string, done?: boolean, forkStatus?: "open" | "promoted" | "dismissed" }`
    - `{ type: "remove_item", goalId?: string, kind: "todo" | "confirm" | "fork", itemId: string }`
    - `{ type: "promote_fork", goalId?: string, forkId: string, newGoalTitle?: string }`
- **Output**:
  - `content`: compact markdown/plain-text summary of the updated board (IDs, statuses, items) so the assistant stays grounded without excessive tokens.
  - `structuredContent`: `{ board: ConversationBoard, recentConversations: ConversationSummary[], resolvedFromFallback: boolean }` — delivered directly to the open side pane via `ontoolresult`.

#### 2. `dialog_outline_read`
- **Metadata**: none (plain model tool; never triggers side-pane open/focus).
- **Input Schema**: `{ conversationId?: string }`
- **Output**: concise text summary of the board in `content` and advances `lastAgentSeenRevision`.

### App-Only Tools (`_meta: { "ui": { "visibility": ["app"] } }`)

Hidden from the model; callable only by the side-pane UI via `app.callServerTool`.

#### 3. `ui_get_state`
- **Input**: `{ conversationId?: string }`
- **Output**: `structuredContent` with `{ board, recentConversations }` (latest 15 conversations sorted by `updatedAt` descending).

#### 4. `ui_mutate`
- **Input**: `{ conversationId: string, action: UiAction }` where `UiAction` supports:
  - `create_goal`, `rename_goal`, `toggle_fold`, `fold_all`, `unfold_active`, `set_goal_status`, `delete_goal`
  - `add_item`, `update_item`, `toggle_todo`, `promote_todo_to_confirm`, `delete_item`
  - `promote_fork`, `dismiss_fork`
- **Output**: `structuredContent` with updated `{ board, recentConversations }`.

## 6. Side-Pane UI Design (`src/ui/`)

### SDK Handshake & Theming
- Uses `@modelcontextprotocol/ext-apps` (`App`, `applyDocumentTheme`, `applyHostStyleVariables`).
- Registers `ontoolinput`, `ontoolresult`, `ontoolcancelled`, and `onhostcontextchanged` **before** calling `await app.connect()`.
- Applies host theme and CSS variables immediately after `connect()` and on every `onhostcontextchanged` event, with light/dark fallback tokens in `styles.css`.
- Checks `app.getHostCapabilities()` to gate `sendMessage` and `updateModelContext` buttons.
- Zero `localStorage` or `IndexedDB` dependency; all state persists eagerly via `ui_mutate`.

### Visual Structure & User Flows
- **Header**:
  - Title (`Dialog Outline`) + goal count badge.
  - `+ Goal` toggleable inline input (Enter creates a new active GOAL and auto-folds others).
  - `Fold All` / `Unfold Active` icon button.
  - Subtle conversation dropdown **only rendered** when the board was opened via `{}` fallback (or when switching among recent conversations) so normal in-chat usage stays minimal.
- **Sticky Attached Context Bar** (rendered directly under header only when 1+ items are attached):
  - Displays attached pill count and a `Clear` button (calls `app.updateModelContext({ content: [] })`).
  - Placing it under the header avoids any overlap with Antigravity's bottom floating composer when the side pane is maximized.
- **GOAL Card List**:
  - **Folded state**: Single clickable row showing chevron `▸`, status indicator (`● ACTIVE` or `✓ DONE`), GOAL title, optional parent link (`↳ from g1`), and compact counters (`2 TODO · 3 ✓ · 1 ⑂`).
  - **Expanded state**:
    - Header with chevron `▾`, inline-editable GOAL title, `Done` (auto-folds) / `Reopen` button, `📎` (attach entire GOAL summary to next message), and delete button (with inline confirm).
    - **TODO** section (amber/warning accent): checkbox (strikethrough when done), quick `→✓` (promote checked TODO to CONFIRM), inline edit, delete, `💬` (sends `"Let's check this TODO under [GOAL]: <text>"` via `app.sendMessage`), `📎` (toggle context pill), and `+ Add TODO...` input.
    - **CONFIRM** section (green/success accent): check rows, inline edit, delete, `📎`, and `+ Add CONFIRM...` input.
    - **FORK** section (blue/info accent):
      - Open forks show `↗` (**Branch & Discuss**: calls `ui_mutate(promote_fork)` to create/activate the new GOAL and auto-fold the current one, then calls `app.sendMessage("Let's branch into exploring this fork: <text>")`), a quiet branch button (`↳` promotes to GOAL without sending a chat message yet), `📎` (attach), dismiss, and delete.
      - Promoted forks display a clickable chip (`→ g2`) that unfolds and scrolls to the promoted GOAL card.
      - `+ Add FORK...` input.
- **Context Pill Format (`updateModelContext`)**:
  - Each attached item emits a `text` content block with `_meta: { "com.google.antigravity/ui": { "label": "<KIND>: <short title>" } }` and structured context text containing the GOAL title, section, ID, and item text.
- **Optimistic Error Handling**:
  - If `ui_mutate` fails, the UI reverts to the last confirmed board snapshot and displays a dismissible inline error banner.

## 7. Agent Rule & Sync Hook

### Always-On Rule (`plugin/rules/AGENTS.md`)
Concise behavioral guidelines (~25 lines) loaded whenever the plugin is enabled:
- **Stay quiet on simple chats**: Do not call `dialog_outline_sync` for quick Q&A, single-command tasks, greetings, or straightforward one-step fixes.
- **Activate on planning/design chats**: When brainstorming, designing architecture, planning multi-step work, or comparing approaches (or when the user asks to track an outline), maintain the conversation's outline with `dialog_outline_sync` passing the current `conversationId`.
- **Incremental updates (at most once per turn)**:
  - Use `start_goal` when a new design topic/idea begins (auto-folds previous cards).
  - Add concise 1-line `todos` for open questions/items to check later, `confirms` when consensus is reached (checking off resolved TODOs), and `forks` for concurrent/branching ideas worth revisiting.
  - Mark a GOAL `status: "done"` when discussion concludes (auto-folds it).
  - Never rewrite or clobber existing items; mutate incrementally using item/goal IDs.

### Lightweight Sync Hook (`src/hook/sync-hook.ts`)
- Reads hook JSON payload from `stdin`, reads `PLUGIN_DATA` from `process.env.PLUGIN_DATA`, and writes strict protojson camelCase JSON to `stdout`.
- **`SessionStart`**: writes `{ latestConversationId: input.conversationId, updatedAt }` atomically to `$PLUGIN_DATA/active_session.json`, outputs `{}`.
- **`PreInvocation`**:
  - If `input.invocationNum !== 0`, immediately outputs `{}` and exits `0`.
  - Updates `active_session.json` with `input.conversationId`.
  - Loads `$PLUGIN_DATA/conversations/<conversationId>.json` if it exists.
  - If `board.revision > board.lastAgentSeenRevision` and `board.pendingUserChanges.length > 0`:
    - Builds a concise single-paragraph `systemMessage` listing the user's manual panel edits since the last turn (e.g., `"[Dialog Outline] User updated the side pane: ..."`).
    - Sets `board.lastAgentSeenRevision = board.revision`, clears `board.pendingUserChanges`, saves atomically.
    - Outputs `{ "injectSteps": [{ "systemMessage": { "systemMessage": "..." } }] }`.
  - Otherwise outputs `{}`.
- Wrapped in a top-level `try/catch`: any unexpected error writes `{}` and exits `0` (strict fail-open).

## 8. Testing & Verification Strategy

1. **Unit Tests — Board Store (`tests/board-store.test.ts`)**:
   - Auto-folding on `start_goal` / `create_goal`.
   - Auto-folding on `status: "done"` and unfolding + re-folding others on reopen.
   - Manual fold toggle preserving `status`.
   - `promote_fork` creating linked child GOAL (`parentGoalId`, `originForkId`), auto-folding parent, and idempotency when re-promoting an already-promoted fork.
   - `promote_todo_to_confirm` marking TODO done and adding deduplicated CONFIRM.
   - Case-insensitive deduplication in `add_items`.
   - Revision increments and `pendingUserChanges` tracking for user vs agent mutations.
2. **Unit Tests — Persistence (`tests/persistence.test.ts`)**:
   - Atomic write and read round-trip across separate store instances.
   - `conversationId` sanitization rejecting traversal patterns (`../`, slashes).
   - Corrupt JSON backup and clean recovery.
   - `active_session.json` tracking and `recentConversations` ordering.
3. **Unit Tests — Sync Hook (`tests/sync-hook.test.ts`)**:
   - `SessionStart` updates `active_session.json` and emits `{}`.
   - `PreInvocation` (`invocationNum: 0`) emits `injectSteps` when user edits exist, then emits `{}` on subsequent run (idempotency).
   - `PreInvocation` (`invocationNum > 0`) immediately emits `{}` without consuming changes.
   - Missing `PLUGIN_DATA` or corrupt board fails open with `{}`.
4. **Integration Tests — MCP Server (`tests/mcp-server.test.ts`)**:
   - Connects an MCP client over in-memory/stdio transport to the real server.
   - Verifies `tools/list` exposes `dialog_outline_sync` with `ui.resourceUri`, `com.google.antigravity/ui.entrypoints` (`aux_pane`, no `global`), `dialog_outline_read`, and app-only tools (`visibility: ["app"]`).
   - Verifies `resources/read` for `ui://dialog-outline/app.html` returns `text/html;profile=mcp-app`, non-empty HTML under 10 MiB, with no external `<script src="http...">` or `<link href="http...">` tags (CSP compliance).
   - Verifies empty `{}` call to `dialog_outline_sync` succeeds cleanly.
   - End-to-end round-trip: `SessionStart` hook → agent `dialog_outline_sync` → UI `ui_mutate` → `PreInvocation` hook detects user delta → agent `dialog_outline_sync` refreshes board.
5. **Live Antigravity Plugin Verification**:
   - Install bundle to `~/.gemini/config/plugins/dialog-outline/`.
   - Query Antigravity's `GetAllPlugins` RPC to verify discovery of `dialog-outline`, `rules/AGENTS.md`, `hooks.json`, and `dialog-outline_outline` MCP server.
   - Call `RefreshMcpServers` for `dialog-outline_outline` and verify clean initialization.
