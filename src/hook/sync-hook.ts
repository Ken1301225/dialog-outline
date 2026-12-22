import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { formatUserChangesNotice } from '../shared/format.js';
import { markAgentSeen } from '../store/board-store.js';
import { BoardRepository, validateConversationId } from '../store/persistence.js';

export interface HookInput {
  hookEventName?: string;
  conversationId?: string;
  invocationNum?: number;
}

export interface HookOutput {
  injectSteps?: Array<{
    systemMessage: {
      systemMessage: string;
    };
  }>;
}

export function handleHookEvent(input: HookInput, dataDir: string): HookOutput {
  try {
    if (!dataDir || !input.conversationId) {
      return {};
    }

    const conversationId = validateConversationId(input.conversationId);
    const repo = new BoardRepository(dataDir);

    if (input.hookEventName === 'SessionStart') {
      repo.recordActiveSession(conversationId);
      return {};
    }

    if (input.hookEventName === 'PreInvocation') {
      if (input.invocationNum !== 0) {
        return {};
      }

      repo.recordActiveSession(conversationId);

      if (!repo.boardExists(conversationId)) {
        return {};
      }

      const board = repo.loadBoard(conversationId);
      if (board.revision <= board.lastAgentSeenRevision || board.pendingUserChanges.length === 0) {
        return {};
      }

      const notice = formatUserChangesNotice(board);
      const updated = markAgentSeen(board);
      repo.saveBoard(updated);

      if (!notice) {
        return {};
      }

      return {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: notice,
            },
          },
        ],
      };
    }

    return {};
  } catch {
    return {};
  }
}

function resolveDefaultDataDir(): string {
  return (
    process.env.PLUGIN_DATA ||
    path.join(os.homedir(), '.gemini', 'config', 'plugin-data', 'dialog-outline')
  );
}

function runCli(): void {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    if (!raw) {
      process.stdout.write('{}\n');
      return;
    }
    const input = JSON.parse(raw) as HookInput;
    const output = handleHookEvent(input, resolveDefaultDataDir());
    process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    process.stdout.write('{}\n');
  }
}

const isDirectExecution =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  runCli();
}
