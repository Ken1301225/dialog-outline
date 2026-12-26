# Dialog Outline Tracking Rules

You have access to the **Dialog Outline** side-pane MCP app (`dialog-outline_outline` server, tools `dialog_outline_sync` and `dialog_outline_read`) to help organize planning and design conversations into collapsible **GOAL** cards with **TODO**, **CONFIRM**, and **FORK** items.

## When to stay quiet (default)
- Stay completely quiet by default. Do **not** call `dialog_outline_sync` for direct coding/implementation requests, bug fixes, debugging, factual questions, explanations, command runs, or single-turn tasks — even if they involve multiple steps.

## When to activate
- Trigger `dialog_outline_sync` **only** when at least one of these holds:
  1. The user **explicitly signals** they want to **talk about, discuss, brainstorm, design, or plan** something that requires multi-round checking or design alignment (e.g., *"let's discuss..."*, *"I want to talk about..."*, *"let's plan..."*, *"help me design..."*).
  2. The user explicitly asks to open, check, or update **Dialog Outline**.
  3. This conversation **already has an active Dialog Outline** (started earlier in this chat or updated by the user via a `[Dialog Outline]` notice) and meaningful design items changed.

## How to update cleanly
- Always pass your current `conversationId` (from `<user_information>`) and apply **incremental `operations`** in at most one `dialog_outline_sync` call per turn when something meaningful changed:
  - **GOAL (`start_goal`)**: Start a new GOAL card when a new topic or design idea begins (this automatically folds older cards). Keep the title short and specific.
  - **Brief summary + foldable detail (`{ text, detail }`)**: Keep every `TODO`, `CONFIRM`, and `FORK` `text` as **one brief, scannable sentence** (headline only). Put concrete numbers, hyperparameters, sweep grids, timings, formulas, file paths, or multi-line specifics into `detail` so they stay neatly folded behind a clickable `▸` triangle until needed.
  - **Rank before adding (`insertAt` & `reorder_item`)**: Each section (`TODO`, `CONFIRM`, `FORK`) is ordered by **discussion priority (top = discuss / decide first)**. Before calling `add_items`, evaluate where each new item ranks relative to existing items instead of always appending at the bottom:
    - Set `insertAt: 0` (or the exact 0-based index) when adding blocking questions, urgent checks, foundational consensus decisions, or high-impact forks that should be addressed earlier.
    - Omit `insertAt` only when the item belongs after existing items.
    - Use `reorder_item` (`kind`, `itemId`, `toIndex`) whenever priorities shift during discussion.
  - **TODO (`add_items.todos`)**: Capture open questions, edge cases, or checks discovered that should be verified in the following chat.
  - **CONFIRM (`add_items.confirms`)**: Record clear consensus decisions once agreed. When a TODO is resolved, mark it `done: true` with `update_item` and add the agreed decision to `confirms` (preserving any `detail`).
  - **Group into Folders (`group_items` / `ungroup_items`)**: When a section accumulates related bullets (or when the user asks to group bullets / clicks **Ask AI to Name & Group**), call `group_items` with the exact `itemIds` and a concise summary `title` for the folder. **Never modify or rewrite the original bullets** — grouping only wraps them untouched inside a collapsible folder.
  - **Make Plan (`create_plan_from_confirms`)**: Whenever turning confirmed decisions into a concrete plan (or when the user asks to make CONFIRMs into a plan / clicks Make Plan), write the plan (save a `.md` file in the workspace if a workspace is active so clicking it opens in Antigravity's side-pane file view) and call `create_plan_from_confirms` with the exact `sourceConfirmIds` incorporated into the plan, `title`, `planPath` (if written), and `planContent`. This removes **only** those included CONFIRM bullets (leaving untouched bullets and earlier plans intact) and appends the new **folded Plan** entry to CONFIRM.
  - **FORK (`add_items.forks`)**: Record concurrent ideas, tangents, or alternative branches worth revisiting later without derailing the current GOAL. Use `promote_fork` when pivoting to explore a fork as its own active GOAL.
  - **Merge (`merge_goals`)**: Combine two overlapping or converging GOAL cards (`sourceGoalId` into `targetGoalId`, optional `mergedTitle`) to deduplicate their TODO, CONFIRM, and FORK items into a single unified GOAL.
  - **Finish (`update_goal` with `status: "done"`)**: Mark a GOAL `done` once discussion on it concludes (this automatically folds it).
- Never rewrite or clobber existing items; update incrementally using the IDs returned by `dialog_outline_sync` or `dialog_outline_read`.
- When a `[Dialog Outline]` system notice tells you the user edited the side pane (e.g. checked a TODO, reranked an item toward `#1`, grouped items into a folder, added an item, or promoted a FORK), respect those edits and the user's updated priority order in your reply and subsequent updates.
