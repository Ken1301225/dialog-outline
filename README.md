# Dialog Outline — Antigravity Plugin

An Antigravity MCP App plugin that renders a live, collapsible outline in the **side pane** (`aux_pane`) alongside planning and design chats.

Each design topic appears as a **GOAL** card organized into three sections:
- **GOAL**: Card title representing what is being designed.
- **TODO**: Open questions or checks discovered for follow-up in chat.
- **CONFIRM**: Consensus decisions reached for this idea.
- **FORK**: Concurrent or alternative ideas branching from the current topic.

## Features
- **Auto-folding cards**: Starting a new GOAL or marking a GOAL `Done` automatically folds older/completed cards; click any card header to fold or unfold manually at any time.
- **Quiet by default, explicit discussion/plan trigger**: Bundled `rules/AGENTS.md` stays silent on regular coding, debugging, and Q&A chats, and only opens Dialog Outline when you explicitly ask to talk about, discuss, brainstorm, or plan a multi-round design (or ask to open the outline).
- **Full manual editing + chat integration**:
  - **Brief summaries + foldable `▸` details**: Every TODO, CONFIRM, and FORK shows a concise 1-sentence headline with concrete numbers, hyperparameters, and specifics neatly folded behind a clickable `▸` triangle.
  - **Collapsible bullet folders (`Group`)**: Group related TODO, CONFIRM, or FORK bullets into a summary-named folder (locally or via **Ask AI to Name & Group**) without modifying any original bullets; unfold or ungroup anytime.
  - Double-click any GOAL title, folder name, bullet, or unfolded detail to edit inline.
  - Rerank **TODO**, **CONFIRM**, and **FORK** items by drag-and-drop, stacked `▲`/`▼` buttons (`Shift+click` for top/bottom), or one-click **`⤒` Move to top** — and the assistant ranks new items by discussion priority (`insertAt`) before inserting them.
  - Check off TODOs, promote a resolved TODO straight into **CONFIRM** (`→✓`), or click **`💬`** to discuss a TODO in chat.
  - Consolidate selected **CONFIRM** bullets into a **folded Plan** (`Make Plan` → **Ask AI to Make Plan** or **Pack Locally**): removes only the included CONFIRM bullets, appends a folded `PLAN` entry, and opens the plan directly in the side pane on click.
  - Branch any **FORK** into its own active **GOAL** (`↗` Branch & Discuss, or quiet `↳` Branch) while automatically folding the parent card and preserving parent/child links.
  - Merge two overlapping **GOAL** cards into one (via the card's Merge button or assistant `merge_goals`), deduplicating TODO, CONFIRM, and FORK items and updating branch links.
  - Attach individual items or an entire GOAL as context pills (`📎`) for your next message.
- **Two-way sync hook**: Lightweight `SessionStart` / `PreInvocation` hook notifies the assistant of manual UI edits between turns so manual changes and AI updates stay in sync.
- **Per-conversation persistence**: Stored atomically as JSON under Antigravity's `${PLUGIN_DATA}`.

## Install on Any Machine / Server

**Prerequisite:** Node.js **20+** on `PATH`.

```bash
git clone https://github.com/Ken1301225/dialog-outline.git
cd dialog-outline
npm install
npm run install:plugin
```

This builds the standalone MCP server, sync hook, and single-file CSP-compliant UI and installs the bundle into:
- Linux / macOS: `~/.gemini/config/plugins/dialog-outline/`
- Windows: `%USERPROFILE%\.gemini\config\plugins\dialog-outline\`

Antigravity automatically discovers the installed plugin directory. (If the side pane `+` menu or Plugins UI hasn't refreshed its cache yet, refresh the UI or restart Antigravity.)

### Updating Later

```bash
cd dialog-outline
git pull
npm install
npm run install:plugin
```

> **Note (`nvm` / remote servers):** Ensure `node` (v20+) is reachable on the default `PATH` used by Antigravity (not only interactive shell profiles). If needed, symlink your Node binary into `/usr/local/bin/node`.

## Development

```bash
npm run typecheck   # TypeScript strict check
npm test            # Run Vitest unit, MCP integration, and standalone bundle tests
npm run build       # Build dist/app.html, dist/server.mjs, and dist/sync-hook.mjs
```
