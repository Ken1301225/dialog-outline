import fs from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatBoardSummary } from '../shared/format.js';
import type { AgentOperation, BoardPayload, UiAction } from '../shared/types.js';
import { applyAgentOperations, applyUiAction, markAgentSeen } from '../store/board-store.js';
import { BoardRepository } from '../store/persistence.js';

export const UI_RESOURCE_URI = 'ui://dialog-outline/app.html';
export const UI_MIME_TYPE = 'text/html;profile=mcp-app';

const GoalStatusSchema = z.enum(['active', 'done']);
const ForkStatusSchema = z.enum(['open', 'promoted', 'dismissed']);
const ItemKindSchema = z.enum(['todo', 'confirm', 'fork']);

const AgentOperationSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('start_goal'),
    title: z.string().min(1).describe('Concise title of the new GOAL being discussed.'),
  }),
  z.object({
    type: z.literal('update_goal'),
    goalId: z.string().optional().describe('Target GOAL ID (defaults to activeGoalId).'),
    title: z.string().min(1).optional(),
    status: GoalStatusSchema.optional().describe('Set "done" when finished (auto-folds), or "active" to reopen.'),
    folded: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('add_items'),
    goalId: z.string().optional().describe('Target GOAL ID (defaults to activeGoalId).'),
    insertAt: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        'Optional 0-based priority rank where items should be inserted (0 = top / discuss first). Consider relative priority before adding; omit to append at the bottom.',
      ),
    todos: z.array(z.string().min(1)).optional().describe('Things discovered to check in the following chat.'),
    confirms: z.array(z.string().min(1)).optional().describe('Consensus decisions reached for this idea.'),
    forks: z.array(z.string().min(1)).optional().describe('Concurrent or alternative ideas branching from this topic.'),
  }),
  z.object({
    type: z.literal('update_item'),
    goalId: z.string().optional(),
    kind: ItemKindSchema,
    itemId: z.string().min(1),
    text: z.string().min(1).optional(),
    done: z.boolean().optional(),
    forkStatus: ForkStatusSchema.optional(),
  }),
  z.object({
    type: z.literal('remove_item'),
    goalId: z.string().optional(),
    kind: ItemKindSchema,
    itemId: z.string().min(1),
  }),
  z.object({
    type: z.literal('promote_fork'),
    goalId: z.string().optional(),
    forkId: z.string().min(1),
    newGoalTitle: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('merge_goals'),
    sourceGoalId: z.string().min(1).describe('GOAL ID to absorb and remove.'),
    targetGoalId: z.string().min(1).describe('GOAL ID that keeps all merged items.'),
    mergedTitle: z.string().min(1).optional().describe('Optional new title for the merged GOAL.'),
  }),
  z.object({
    type: z.literal('reorder_item'),
    goalId: z.string().optional().describe('Target GOAL ID (defaults to activeGoalId).'),
    kind: ItemKindSchema,
    itemId: z.string().min(1).describe('Item ID to move (e.g. t3, c2, f1).'),
    toIndex: z
      .number()
      .int()
      .min(0)
      .describe('Target 0-based rank inside the section (0 = top / highest discussion priority).'),
  }),
]);

const UiActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create_goal'), title: z.string().min(1) }),
  z.object({ type: z.literal('rename_goal'), goalId: z.string().min(1), title: z.string().min(1) }),
  z.object({ type: z.literal('toggle_fold'), goalId: z.string().min(1) }),
  z.object({ type: z.literal('fold_all') }),
  z.object({ type: z.literal('unfold_active') }),
  z.object({ type: z.literal('set_goal_status'), goalId: z.string().min(1), status: GoalStatusSchema }),
  z.object({ type: z.literal('delete_goal'), goalId: z.string().min(1) }),
  z.object({ type: z.literal('add_item'), goalId: z.string().min(1), kind: ItemKindSchema, text: z.string().min(1) }),
  z.object({
    type: z.literal('update_item'),
    goalId: z.string().min(1),
    kind: ItemKindSchema,
    itemId: z.string().min(1),
    text: z.string().min(1),
  }),
  z.object({
    type: z.literal('toggle_todo'),
    goalId: z.string().min(1),
    itemId: z.string().min(1),
    done: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('promote_todo_to_confirm'),
    goalId: z.string().min(1),
    itemId: z.string().min(1),
    confirmText: z.string().optional(),
  }),
  z.object({
    type: z.literal('delete_item'),
    goalId: z.string().min(1),
    kind: ItemKindSchema,
    itemId: z.string().min(1),
  }),
  z.object({
    type: z.literal('promote_fork'),
    goalId: z.string().min(1),
    forkId: z.string().min(1),
    newGoalTitle: z.string().optional(),
  }),
  z.object({ type: z.literal('dismiss_fork'), goalId: z.string().min(1), forkId: z.string().min(1) }),
  z.object({
    type: z.literal('merge_goals'),
    sourceGoalId: z.string().min(1),
    targetGoalId: z.string().min(1),
    mergedTitle: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('reorder_item'),
    goalId: z.string().min(1),
    kind: ItemKindSchema,
    itemId: z.string().min(1),
    toIndex: z.number().int().min(0),
  }),
]);

export interface DialogOutlineServerOptions {
  dataDir: string;
  htmlPath: string;
}

function readAppHtml(defaultHtmlPath: string): string {
  const override = process.env.DIALOG_OUTLINE_APP_HTML;
  const targetPath = override && override.trim().length > 0 ? override.trim() : defaultHtmlPath;
  return fs.readFileSync(targetPath, 'utf8');
}

export function createDialogOutlineServer(options: DialogOutlineServerOptions): McpServer {
  const repo = new BoardRepository(options.dataDir);

  const server = new McpServer(
    {
      name: 'dialog-outline',
      version: '1.0.0',
    },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    },
  );

  server.registerResource(
    'Dialog Outline UI',
    UI_RESOURCE_URI,
    {
      title: 'Dialog Outline Side-Pane App',
      description: 'Interactive side-pane outline for GOAL, TODO, CONFIRM, and FORK threads.',
      mimeType: UI_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => {
      const html = readAppHtml(options.htmlPath);
      return {
        contents: [
          {
            uri: UI_RESOURCE_URI,
            mimeType: UI_MIME_TYPE,
            text: html,
            _meta: {
              ui: {
                prefersBorder: false,
              },
            },
          },
        ],
      };
    },
  );

  server.registerTool(
    'dialog_outline_sync',
    {
      title: 'Dialog Outline',
      description:
        'Open or update the Dialog Outline side pane for a conversation. Pass conversationId and incremental operations (start_goal, update_goal, add_items with optional insertAt rank, update_item, remove_item, reorder_item, promote_fork, merge_goals), or call with {} to open the current outline.',
      inputSchema: {
        conversationId: z
          .string()
          .optional()
          .describe('Conversation ID from <user_information>. Omit when opening manually.'),
        operations: z
          .array(AgentOperationSchema)
          .optional()
          .describe('Ordered batch of incremental outline updates to apply atomically.'),
      },
      _meta: {
        ui: {
          resourceUri: UI_RESOURCE_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [{ type: 'aux_pane', title: 'Dialog Outline' }],
        },
      },
    },
    async (args) => {
      try {
        const { conversationId, resolvedFromFallback } = repo.resolveConversationId(
          args?.conversationId,
        );
        const ops = (args?.operations ?? []) as AgentOperation[];
        let board = repo.loadBoard(conversationId);

        if (ops.length > 0) {
          board = applyAgentOperations(board, ops);
          repo.saveBoard(board);
          repo.recordActiveSession(conversationId);
        } else if (!resolvedFromFallback && repo.boardExists(conversationId)) {
          if (board.pendingUserChanges.length > 0) {
            board = markAgentSeen(board);
            repo.saveBoard(board);
          }
          repo.recordActiveSession(conversationId);
        }

        const payload: BoardPayload = {
          board,
          recentConversations: repo.listRecentConversations(15),
          resolvedFromFallback,
        };

        return {
          content: [{ type: 'text', text: formatBoardSummary(board) }],
          structuredContent: payload,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Dialog Outline error: ${message}` }],
        };
      }
    },
  );

  server.registerTool(
    'dialog_outline_read',
    {
      title: 'Read Dialog Outline',
      description:
        'Silently read the current conversation Dialog Outline (GOAL, TODO, CONFIRM, FORK) without opening or focusing the side pane.',
      inputSchema: {
        conversationId: z
          .string()
          .optional()
          .describe('Conversation ID from <user_information>.'),
      },
    },
    async (args) => {
      try {
        const { conversationId } = repo.resolveConversationId(args?.conversationId);
        let board = repo.loadBoard(conversationId);
        if (repo.boardExists(conversationId) && board.pendingUserChanges.length > 0) {
          board = markAgentSeen(board);
          repo.saveBoard(board);
        }
        return {
          content: [{ type: 'text', text: formatBoardSummary(board) }],
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: `Dialog Outline read error: ${message}` }],
        };
      }
    },
  );

  server.registerTool(
    'ui_get_state',
    {
      title: 'Get Dialog Outline UI State',
      description: 'App-only tool to fetch the board and recent conversations list.',
      inputSchema: {
        conversationId: z.string().optional(),
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      try {
        const { conversationId, resolvedFromFallback } = repo.resolveConversationId(
          args?.conversationId,
        );
        const board = repo.loadBoard(conversationId);
        const payload: BoardPayload = {
          board,
          recentConversations: repo.listRecentConversations(15),
          resolvedFromFallback,
        };
        return {
          content: [{ type: 'text', text: formatBoardSummary(board) }],
          structuredContent: payload,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
        };
      }
    },
  );

  server.registerTool(
    'ui_mutate',
    {
      title: 'Mutate Dialog Outline from UI',
      description: 'App-only tool to persist user edits made in the Dialog Outline side pane.',
      inputSchema: {
        conversationId: z.string().min(1),
        action: UiActionSchema,
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
    async (args) => {
      try {
        const { conversationId } = repo.resolveConversationId(args.conversationId);
        const current = repo.loadBoard(conversationId);
        const updated = applyUiAction(current, args.action as UiAction);
        repo.saveBoard(updated);
        repo.recordActiveSession(conversationId);

        const payload: BoardPayload = {
          board: updated,
          recentConversations: repo.listRecentConversations(15),
          resolvedFromFallback: false,
        };
        return {
          content: [{ type: 'text', text: formatBoardSummary(updated) }],
          structuredContent: payload,
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          isError: true,
          content: [{ type: 'text', text: message }],
        };
      }
    },
  );

  return server;
}
