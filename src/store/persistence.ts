import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ConversationBoard, ConversationSummary } from '../shared/types.js';
import { createEmptyBoard } from './board-store.js';

const CONVERSATION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_READ_PLAN_BYTES = 512 * 1024;

interface ActiveSessionRecord {
  latestConversationId: string;
  updatedAt: string;
}

interface CachedBoardEntry {
  mtimeMs: number;
  size: number;
  board: ConversationBoard;
}

interface CachedSummaryEntry {
  mtimeMs: number;
  size: number;
  summary: ConversationSummary;
}

export function validateConversationId(raw: string): string {
  const trimmed = raw.trim();
  if (!CONVERSATION_ID_PATTERN.test(trimmed)) {
    throw new Error(
      `Invalid conversationId "${raw}". Expected 1-128 characters matching [a-zA-Z0-9_-].`,
    );
  }
  return trimmed;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const rand = crypto.randomBytes(4).toString('hex');
  const tempPath = `${filePath}.tmp.${process.pid}.${rand}`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempPath, filePath);
}

function buildSummaryFromBoard(board: ConversationBoard): ConversationSummary {
  const activeGoal =
    board.goals.find((g) => g.id === board.activeGoalId) ?? board.goals[board.goals.length - 1];
  const openTodoCount = board.goals.reduce(
    (acc, g) => acc + g.todos.filter((t) => !t.done).length,
    0,
  );
  return {
    conversationId: board.conversationId,
    activeGoalTitle: activeGoal?.title ?? null,
    goalCount: board.goals.length,
    openTodoCount,
    updatedAt: typeof board.updatedAt === 'string' ? board.updatedAt : '',
  };
}

export class BoardRepository {
  private readonly conversationsDir: string;
  private readonly plansDir: string;
  private readonly activeSessionPath: string;
  private readonly boardCache = new Map<string, CachedBoardEntry>();
  private readonly summaryCache = new Map<string, CachedSummaryEntry>();

  constructor(private readonly dataDir: string) {
    this.conversationsDir = path.join(dataDir, 'conversations');
    this.plansDir = path.join(dataDir, 'plans');
    this.activeSessionPath = path.join(dataDir, 'active_session.json');
  }

  savePlanMarkdown(conversationId: string, confirmId: string, markdown: string): string {
    const validConvId = validateConversationId(conversationId);
    const safeConfirmId = confirmId.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeConfirmId) {
      throw new Error(`Invalid confirmId "${confirmId}".`);
    }
    fs.mkdirSync(this.plansDir, { recursive: true });
    const filePath = path.join(this.plansDir, `${validConvId}-${safeConfirmId}.md`);
    const rand = crypto.randomBytes(4).toString('hex');
    const tempPath = `${filePath}.tmp.${process.pid}.${rand}`;
    fs.writeFileSync(tempPath, markdown, 'utf8');
    fs.renameSync(tempPath, filePath);
    return pathToFileURL(filePath).href;
  }

  readPlanMarkdown(planUri: string): string | null {
    if (!planUri || !planUri.startsWith('file://')) {
      return null;
    }
    try {
      const filePath = fileURLToPath(planUri);
      if (!fs.existsSync(filePath)) return null;
      const raw = fs.readFileSync(filePath, 'utf8');
      return Buffer.byteLength(raw, 'utf8') > MAX_READ_PLAN_BYTES
        ? raw.slice(0, MAX_READ_PLAN_BYTES)
        : raw;
    } catch {
      return null;
    }
  }

  private boardPath(conversationId: string): string {
    const validId = validateConversationId(conversationId);
    return path.join(this.conversationsDir, `${validId}.json`);
  }

  boardExists(conversationId: string): boolean {
    return fs.existsSync(this.boardPath(conversationId));
  }

  loadBoard(conversationId: string): ConversationBoard {
    const validId = validateConversationId(conversationId);
    const filePath = this.boardPath(validId);

    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch {
      this.boardCache.delete(validId);
      return createEmptyBoard(validId);
    }

    const cached = this.boardCache.get(validId);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return structuredClone(cached.board);
    }

    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ConversationBoard>;
      if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.goals)) {
        const empty = createEmptyBoard(validId);
        const hydrated: ConversationBoard = {
          ...empty,
          ...parsed,
          nextIds: { ...empty.nextIds, ...(parsed.nextIds ?? {}) },
          conversationId: validId,
        };
        this.boardCache.set(validId, { mtimeMs: stat.mtimeMs, size: stat.size, board: hydrated });
        this.summaryCache.set(filePath, {
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          summary: buildSummaryFromBoard(hydrated),
        });
        return structuredClone(hydrated);
      }
      throw new SyntaxError('Unexpected board schema');
    } catch {
      this.boardCache.delete(validId);
      const backupPath = `${filePath}.corrupt.${Date.now()}`;
      try {
        fs.renameSync(filePath, backupPath);
      } catch {
        // Ignore rename failure during best-effort backup.
      }
      return createEmptyBoard(validId);
    }
  }

  saveBoard(board: ConversationBoard): void {
    const validId = validateConversationId(board.conversationId);
    const normalized: ConversationBoard = { ...board, conversationId: validId };
    const filePath = this.boardPath(validId);
    writeJsonAtomic(filePath, normalized);
    try {
      const stat = fs.statSync(filePath);
      this.boardCache.set(validId, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        board: structuredClone(normalized),
      });
      this.summaryCache.set(filePath, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        summary: buildSummaryFromBoard(normalized),
      });
    } catch {
      this.boardCache.delete(validId);
      this.summaryCache.delete(filePath);
    }
  }

  recordActiveSession(conversationId: string, now: string = new Date().toISOString()): void {
    const validId = validateConversationId(conversationId);
    const payload: ActiveSessionRecord = {
      latestConversationId: validId,
      updatedAt: now,
    };
    writeJsonAtomic(this.activeSessionPath, payload);
  }

  getActiveSessionId(): string | null {
    if (!fs.existsSync(this.activeSessionPath)) {
      return null;
    }
    try {
      const raw = fs.readFileSync(this.activeSessionPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ActiveSessionRecord>;
      if (typeof parsed.latestConversationId === 'string') {
        return validateConversationId(parsed.latestConversationId);
      }
      return null;
    } catch {
      return null;
    }
  }

  resolveConversationId(explicitId?: string): {
    conversationId: string;
    resolvedFromFallback: boolean;
  } {
    if (explicitId && explicitId.trim().length > 0) {
      return {
        conversationId: validateConversationId(explicitId),
        resolvedFromFallback: false,
      };
    }

    const active = this.getActiveSessionId();
    if (active) {
      return { conversationId: active, resolvedFromFallback: true };
    }

    const recent = this.listRecentConversations(1);
    if (recent[0]) {
      return { conversationId: recent[0].conversationId, resolvedFromFallback: true };
    }

    return { conversationId: 'default', resolvedFromFallback: true };
  }

  listRecentConversations(limit = 15): ConversationSummary[] {
    if (!fs.existsSync(this.conversationsDir)) {
      return [];
    }

    const summaries: ConversationSummary[] = [];
    const seenPaths = new Set<string>();
    const entries = fs.readdirSync(this.conversationsDir);
    for (const entry of entries) {
      if (!entry.endsWith('.json') || entry.includes('.tmp.') || entry.includes('.corrupt.')) {
        continue;
      }
      const filePath = path.join(this.conversationsDir, entry);
      seenPaths.add(filePath);
      try {
        const stat = fs.statSync(filePath);
        const cached = this.summaryCache.get(filePath);
        if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
          summaries.push(cached.summary);
          continue;
        }
        const raw = fs.readFileSync(filePath, 'utf8');
        const board = JSON.parse(raw) as Partial<ConversationBoard>;
        if (!board || board.schemaVersion !== 1 || !Array.isArray(board.goals)) {
          continue;
        }
        const conversationId =
          typeof board.conversationId === 'string'
            ? validateConversationId(board.conversationId)
            : validateConversationId(entry.slice(0, -5));
        const summary = buildSummaryFromBoard({
          ...createEmptyBoard(conversationId),
          ...board,
          conversationId,
        });
        this.summaryCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, summary });
        summaries.push(summary);
      } catch {
        continue;
      }
    }

    for (const key of this.summaryCache.keys()) {
      if (!seenPaths.has(key)) this.summaryCache.delete(key);
    }

    summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return summaries.slice(0, limit);
  }
}
