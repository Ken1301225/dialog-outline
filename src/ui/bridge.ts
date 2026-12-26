import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps/app-with-deps';
import type { BoardPayload } from '../shared/types.js';

export interface BridgeState {
  connected: boolean;
  canSendMessage: boolean;
  canUpdateContext: boolean;
  payload: BoardPayload | null;
  error: string | null;
}

type Listener = (state: BridgeState) => void;

const TOGGLE_RESULT_SCHEMA = {
  '~standard': {
    version: 1 as const,
    vendor: 'dialog-outline',
    validate: (value: unknown) => ({
      value: (value && typeof value === 'object' ? value : {}) as { isError?: boolean },
    }),
  },
};

export function extractPayload(
  result: { structuredContent?: unknown } | undefined,
): BoardPayload | null {
  const sc = result?.structuredContent as BoardPayload | undefined;
  if (sc && sc.board && Array.isArray(sc.board.goals)) {
    return sc;
  }
  return null;
}

export function extractToolErrorText(
  result: { content?: Array<Record<string, unknown>> } | undefined,
  fallback: string,
): string {
  const text = result?.content
    ?.map((c) => (typeof c.text === 'string' ? c.text : ''))
    .filter(Boolean)
    .join(' ');
  return text || fallback;
}

class OutlineBridge {
  readonly app: McpApp;
  private state: BridgeState = {
    connected: false,
    canSendMessage: false,
    canUpdateContext: false,
    payload: null,
    error: null,
  };
  private listeners = new Set<Listener>();
  private receivedToolResult = false;

  constructor() {
    // autoResize: false avoids synchronous ResizeObserver layout reflows in aux_pane.
    this.app = new McpApp(
      { name: 'Dialog Outline', version: '1.1.0' },
      {},
      { autoResize: false },
    );

    this.app.ontoolinput = () => {
      this.patch({ error: null });
    };

    this.app.ontoolresult = (result) => {
      this.receivedToolResult = true;
      const payload = extractPayload(result);
      if (payload) {
        this.patch({ payload, error: null });
      } else if (result.isError) {
        this.patch({
          error: extractToolErrorText(
            result as { content?: Array<Record<string, unknown>> },
            'Failed to update Dialog Outline.',
          ),
        });
      }
    };

    this.app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    // Start the MCP Apps handshake immediately at module load, in parallel with UI mount.
    void this.connect();
  }

  private async connect(): Promise<void> {
    try {
      await this.app.connect();
      const ctx = this.app.getHostContext();
      if (ctx?.theme) applyDocumentTheme(ctx.theme);
      if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

      const caps = this.app.getHostCapabilities();
      this.patch({
        connected: true,
        canSendMessage: Boolean(caps?.message),
        canUpdateContext: Boolean(caps?.updateModelContext),
      });

      // Fallback: if host did not push an initial ontoolresult (e.g. tab restore), fetch state.
      setTimeout(() => {
        if (!this.receivedToolResult && !this.state.payload) {
          void this.fetchState();
        }
      }, 150);
    } catch (err) {
      this.patch({
        error: err instanceof Error ? err.message : 'Unable to connect to host.',
      });
    }
  }

  async fetchState(conversationId?: string): Promise<BoardPayload | null> {
    try {
      const result = await this.app.callServerTool({
        name: 'ui_get_state',
        arguments: conversationId ? { conversationId, includeRecent: true } : { includeRecent: true },
      });
      const payload = extractPayload(result);
      if (payload) {
        this.receivedToolResult = true;
        this.patch({ payload, error: null });
      }
      return payload;
    } catch {
      return null;
    }
  }

  async openFileInAuxPane(uri: string): Promise<boolean> {
    try {
      const toggleRequest = {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      } as unknown as Parameters<McpApp['request']>[0];
      const result = await this.app.request(
        toggleRequest,
        TOGGLE_RESULT_SCHEMA as unknown as Parameters<McpApp['request']>[1],
      );
      return !(result as { isError?: boolean } | undefined)?.isError;
    } catch {
      return false;
    }
  }

  getState(): BridgeState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private patch(partial: Partial<BridgeState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}

export const outlineBridge = new OutlineBridge();
