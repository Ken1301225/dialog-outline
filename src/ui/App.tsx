import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App as McpApp,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';
import type {
  BoardPayload,
  ConfirmItem,
  ConversationBoard,
  ConversationSummary,
  ForkItem,
  GoalCard as GoalCardModel,
  TodoItem,
  UiAction,
} from '../shared/types.js';
import { GoalCard } from './components/GoalCard.js';
import type { AttachedItemRef } from './components/ItemSection.js';
import { PlanViewer } from './components/PlanViewer.js';

const ToggleAuxPaneResultSchema = z.object({ isError: z.boolean().optional() }).passthrough();

function extractPayload(result: { structuredContent?: unknown } | undefined): BoardPayload | null {
  const sc = result?.structuredContent as BoardPayload | undefined;
  if (sc && sc.board && Array.isArray(sc.board.goals)) {
    return sc;
  }
  return null;
}

function collectValidKeys(board: ConversationBoard): Set<string> {
  const keys = new Set<string>();
  for (const goal of board.goals) {
    keys.add(`${goal.id}:goal`);
    for (const t of goal.todos) keys.add(`${goal.id}:todo:${t.id}`);
    for (const c of goal.confirms) keys.add(`${goal.id}:confirm:${c.id}`);
    for (const f of goal.forks) keys.add(`${goal.id}:fork:${f.id}`);
  }
  return keys;
}

export function App() {
  const appRef = useRef<McpApp | null>(null);
  const [connected, setConnected] = useState(false);
  const [board, setBoard] = useState<ConversationBoard | null>(null);
  const [recentConversations, setRecentConversations] = useState<ConversationSummary[]>([]);
  const [showSwitcher, setShowSwitcher] = useState(false);
  const [canSendMessage, setCanSendMessage] = useState(false);
  const [canUpdateContext, setCanUpdateContext] = useState(false);
  const [attachedItems, setAttachedItems] = useState<AttachedItemRef[]>([]);
  const [creatingGoal, setCreatingGoal] = useState(false);
  const [newGoalTitle, setNewGoalTitle] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [viewingPlan, setViewingPlan] = useState<{ goalId: string; confirmId: string } | null>(
    null,
  );

  const applyPayload = useCallback((payload: BoardPayload) => {
    setBoard(payload.board);
    setRecentConversations(payload.recentConversations ?? []);
    if (payload.resolvedFromFallback && (payload.recentConversations?.length ?? 0) > 1) {
      setShowSwitcher(true);
    }
  }, []);

  useEffect(() => {
    const app = new McpApp({ name: 'Dialog Outline', version: '1.0.0' }, {});
    appRef.current = app;

    app.ontoolinput = () => {
      setErrorMessage(null);
    };

    app.ontoolresult = (result) => {
      const payload = extractPayload(result);
      if (payload) {
        applyPayload(payload);
        setErrorMessage(null);
      } else if (result.isError) {
        const text = result.content
          ?.map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
          .filter(Boolean)
          .join(' ');
        setErrorMessage(text || 'Failed to update Dialog Outline.');
      }
    };

    app.ontoolcancelled = () => {
      setBusy(false);
    };

    app.onhostcontextchanged = (ctx) => {
      if (ctx.theme) applyDocumentTheme(ctx.theme);
      if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    };

    let cancelled = false;
    (async () => {
      try {
        await app.connect();
        if (cancelled) return;
        setConnected(true);

        const ctx = app.getHostContext();
        if (ctx?.theme) applyDocumentTheme(ctx.theme);
        if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

        const caps = app.getHostCapabilities();
        setCanSendMessage(Boolean(caps?.message));
        setCanUpdateContext(Boolean(caps?.updateModelContext));
      } catch (err) {
        if (!cancelled) {
          setErrorMessage(err instanceof Error ? err.message : 'Unable to connect to host.');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyPayload]);

  const syncAttachedContext = useCallback(
    async (items: AttachedItemRef[]) => {
      const app = appRef.current;
      if (!app || !canUpdateContext) return;
      try {
        await app.updateModelContext({
          content: items.map((item) => ({
            type: 'text' as const,
            text: item.text,
            _meta: {
              'com.google.antigravity/ui': {
                label: item.label,
              },
            },
          })),
        });
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Could not update attached chat context.',
        );
      }
    },
    [canUpdateContext],
  );

  const handleToggleAttach = useCallback(
    (ref: AttachedItemRef) => {
      setAttachedItems((prev) => {
        const exists = prev.some((p) => p.key === ref.key);
        const next = exists ? prev.filter((p) => p.key !== ref.key) : [...prev, ref];
        void syncAttachedContext(next);
        return next;
      });
    },
    [syncAttachedContext],
  );

  const handleClearAttached = useCallback(() => {
    setAttachedItems([]);
    void syncAttachedContext([]);
  }, [syncAttachedContext]);

  const handleMutate = useCallback(
    async (action: UiAction): Promise<boolean> => {
      const app = appRef.current;
      if (!app || !board) return false;
      const previous = board;
      setBusy(true);
      setErrorMessage(null);
      try {
        const result = await app.callServerTool({
          name: 'ui_mutate',
          arguments: {
            conversationId: board.conversationId,
            action,
          },
        });
        if (result.isError) {
          const msg = result.content
            ?.map((c) => ('text' in c && typeof c.text === 'string' ? c.text : ''))
            .filter(Boolean)
            .join(' ');
          setBoard(previous);
          setErrorMessage(msg || 'Could not save change.');
          return false;
        }
        const payload = extractPayload(result);
        if (payload) {
          applyPayload(payload);
          const validKeys = collectValidKeys(payload.board);
          setAttachedItems((prev) => {
            const filtered = prev.filter((item) => validKeys.has(item.key));
            if (filtered.length !== prev.length) {
              void syncAttachedContext(filtered);
            }
            return filtered;
          });
        }
        return true;
      } catch (err) {
        setBoard(previous);
        setErrorMessage(err instanceof Error ? err.message : 'Mutation failed.');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [applyPayload, board, syncAttachedContext],
  );

  const handleSwitchConversation = useCallback(
    async (conversationId: string) => {
      const app = appRef.current;
      if (!app) return;
      setBusy(true);
      setErrorMessage(null);
      try {
        const result = await app.callServerTool({
          name: 'ui_get_state',
          arguments: { conversationId },
        });
        const payload = extractPayload(result);
        if (payload) {
          applyPayload(payload);
          setAttachedItems([]);
          void syncAttachedContext([]);
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to switch conversation.');
      } finally {
        setBusy(false);
      }
    },
    [applyPayload, syncAttachedContext],
  );

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newGoalTitle.trim();
    if (!title) return;
    setNewGoalTitle('');
    setCreatingGoal(false);
    await handleMutate({ type: 'create_goal', title });
  };

  const handleDiscussTodo = useCallback(
    async (goal: GoalCardModel, todo: TodoItem) => {
      const app = appRef.current;
      if (!app || !canSendMessage) return;
      try {
        const res = await app.sendMessage({
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Let's check this TODO under GOAL "${goal.title}" (${goal.id}): ${todo.text}`,
            },
          ],
        });
        if (res.isError) {
          setErrorMessage('Could not send TODO message to chat.');
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to send chat message.');
      }
    },
    [canSendMessage],
  );

  const handleBranchAndDiscussFork = useCallback(
    async (goal: GoalCardModel, fork: ForkItem) => {
      const ok = await handleMutate({ type: 'promote_fork', goalId: goal.id, forkId: fork.id });
      if (!ok) return;
      const app = appRef.current;
      if (!app || !canSendMessage) return;
      try {
        const res = await app.sendMessage({
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Let's branch into exploring this FORK from "${goal.title}" (${goal.id}): ${fork.text}`,
            },
          ],
        });
        if (res.isError) {
          setErrorMessage('Promoted FORK to GOAL, but could not send message to chat.');
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to send chat message.');
      }
    },
    [canSendMessage, handleMutate],
  );

  const handleOpenPlan = useCallback(async (goal: GoalCardModel, confirm: ConfirmItem) => {
    const app = appRef.current;
    if (app && confirm.planUri && confirm.planUri.startsWith('file://')) {
      try {
        const toggleRequest = {
          method: 'com.google.antigravity/toggle-aux-pane',
          params: { tabType: 'fileView', uri: confirm.planUri },
        } as unknown as Parameters<McpApp['request']>[0];
        const result = await app.request(toggleRequest, ToggleAuxPaneResultSchema);
        if (!result?.isError) {
          return;
        }
      } catch {
        // Host does not support toggle-aux-pane or rejected the URI; fall back to in-pane reader.
      }
    }
    setViewingPlan({ goalId: goal.id, confirmId: confirm.id });
  }, []);

  const handleRequestAiPlan = useCallback(
    async (goal: GoalCardModel, selectedConfirms: ConfirmItem[], title: string) => {
      const app = appRef.current;
      if (!app || !canSendMessage) return;
      const bulletLines = selectedConfirms.map((c) => `- (${c.id}) ${c.text}`).join('\n');
      const idsList = selectedConfirms.map((c) => c.id).join(', ');
      const prompt = [
        `Please turn these confirmed decisions under GOAL "${goal.title}" (${goal.id}) into a concrete plan titled "${title}":`,
        bulletLines,
        '',
        `After creating the plan (write a markdown file if we have a workspace), update Dialog Outline using create_plan_from_confirms with goalId "${goal.id}", sourceConfirmIds [${idsList}], title "${title}", planPath (if written), and planContent so only those confirmed bullets are cleaned and the folded plan is appended to CONFIRM.`,
      ].join('\n');

      try {
        const res = await app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text: prompt }],
        });
        if (res.isError) {
          setErrorMessage('Could not send Make Plan request to chat.');
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to send chat message.');
      }
    },
    [canSendMessage],
  );

  const handleJumpToGoal = useCallback(
    (goalId: string) => {
      const target = board?.goals.find((g) => g.id === goalId);
      if (target && target.folded) {
        void handleMutate({ type: 'toggle_fold', goalId });
      }
      requestAnimationFrame(() => {
        document.getElementById(`goal-${goalId}`)?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      });
    },
    [board, handleMutate],
  );

  const attachedKeys = useMemo(
    () => new Set(attachedItems.map((item) => item.key)),
    [attachedItems],
  );

  const allFolded = useMemo(
    () => Boolean(board && board.goals.length > 0 && board.goals.every((g) => g.folded)),
    [board],
  );

  const activePlanView = useMemo(() => {
    if (!viewingPlan || !board) return null;
    const goal = board.goals.find((g) => g.id === viewingPlan.goalId);
    const confirm = goal?.confirms.find((c) => c.id === viewingPlan.confirmId);
    if (!goal || !confirm) return null;
    return { goal, confirm };
  }, [board, viewingPlan]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-row">
          <div className="header-title-group">
            <span className="header-title">Dialog Outline</span>
            {board && (
              <span className="count-pill" title="Tracked goals in this conversation">
                {board.goals.length}
              </span>
            )}
          </div>
          <div className="header-actions">
            {board && board.goals.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                title={allFolded ? 'Unfold active GOAL' : 'Fold all GOAL cards'}
                onClick={() =>
                  void handleMutate(allFolded ? { type: 'unfold_active' } : { type: 'fold_all' })
                }
              >
                {allFolded ? 'Unfold Active' : 'Fold All'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={!board || busy}
              onClick={() => setCreatingGoal((prev) => !prev)}
            >
              + Goal
            </button>
          </div>
        </div>

        {showSwitcher && recentConversations.length > 1 && board && (
          <select
            className="conv-switcher"
            aria-label="Switch conversation outline"
            value={board.conversationId}
            onChange={(e) => void handleSwitchConversation(e.target.value)}
          >
            {!recentConversations.some((c) => c.conversationId === board.conversationId) && (
              <option value={board.conversationId}>
                Current ({board.conversationId.slice(0, 12)})
              </option>
            )}
            {recentConversations.map((c) => (
              <option key={c.conversationId} value={c.conversationId}>
                {c.activeGoalTitle
                  ? `${c.activeGoalTitle} (${c.goalCount} goals)`
                  : `${c.conversationId.slice(0, 12)} (${c.goalCount} goals)`}
              </option>
            ))}
          </select>
        )}

        {creatingGoal && (
          <form className="new-goal-form" onSubmit={handleCreateGoal}>
            <input
              className="text-input"
              autoFocus
              value={newGoalTitle}
              onChange={(e) => setNewGoalTitle(e.target.value)}
              placeholder="What are we designing? (auto-folds older goals)"
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setCreatingGoal(false);
                  setNewGoalTitle('');
                }
              }}
            />
            <button type="submit" className="btn btn-primary" disabled={!newGoalTitle.trim()}>
              Start
            </button>
          </form>
        )}
      </header>

      {attachedItems.length > 0 && (
        <div className="attached-bar">
          <span className="attached-bar-text">
            Attached to next message: {attachedItems.length}{' '}
            {attachedItems.length === 1 ? 'item' : 'items'}
          </span>
          <button type="button" className="btn btn-tiny" onClick={handleClearAttached}>
            Clear
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="error-banner" role="alert">
          <span>{errorMessage}</span>
          <button
            type="button"
            className="icon-btn danger"
            aria-label="Dismiss error"
            onClick={() => setErrorMessage(null)}
          >
            ✕
          </button>
        </div>
      )}

      <main className="board-content">
        {activePlanView ? (
          <PlanViewer
            goalTitle={activePlanView.goal.title}
            confirm={activePlanView.confirm}
            canUpdateContext={canUpdateContext}
            isAttached={attachedKeys.has(
              `${activePlanView.goal.id}:confirm:${activePlanView.confirm.id}`,
            )}
            onBack={() => setViewingPlan(null)}
            onToggleAttach={() => {
              const { goal, confirm } = activePlanView;
              const shortText =
                confirm.text.length > 36 ? `${confirm.text.slice(0, 35)}…` : confirm.text;
              handleToggleAttach({
                key: `${goal.id}:confirm:${confirm.id}`,
                label: `PLAN: ${shortText}`,
                text: [
                  `[Dialog Outline — GOAL ${goal.id}: "${goal.title}"] PLAN (${confirm.id}): ${confirm.text}`,
                  confirm.planUri ? `URI: ${confirm.planUri}` : '',
                  confirm.planContent ? `\n${confirm.planContent}` : '',
                ]
                  .filter(Boolean)
                  .join('\n'),
              });
            }}
          />
        ) : !board ? (
          <div className="empty-state">
            <h2>{connected ? 'Loading Dialog Outline…' : 'Connecting…'}</h2>
            <p>Waiting for conversation outline state.</p>
          </div>
        ) : board.goals.length === 0 ? (
          <div className="empty-state">
            <h2>Ready to outline your next idea</h2>
            <p>
              Start planning in chat and the assistant will automatically organize each{' '}
              <strong>GOAL</strong> into structured threads — or add one manually below.
            </p>
            <div className="empty-legend">
              <span className="legend-chip todo">TODO · check next</span>
              <span className="legend-chip confirm">CONFIRM · consensus</span>
              <span className="legend-chip fork">FORK · branch idea</span>
            </div>
            <form className="new-goal-form" onSubmit={handleCreateGoal}>
              <input
                className="text-input"
                value={newGoalTitle}
                onChange={(e) => setNewGoalTitle(e.target.value)}
                placeholder="Start a GOAL manually..."
              />
              <button type="submit" className="btn btn-primary" disabled={!newGoalTitle.trim()}>
                Start
              </button>
            </form>
          </div>
        ) : (
          board.goals.map((goal) => (
            <GoalCard
              key={goal.id}
              goal={goal}
              isActiveGoal={board.activeGoalId === goal.id}
              allGoals={board.goals}
              canSendMessage={canSendMessage}
              canUpdateContext={canUpdateContext}
              attachedKeys={attachedKeys}
              onMutate={handleMutate}
              onDiscussTodo={handleDiscussTodo}
              onBranchAndDiscussFork={handleBranchAndDiscussFork}
              onOpenPlan={handleOpenPlan}
              onRequestAiPlan={handleRequestAiPlan}
              onJumpToGoal={handleJumpToGoal}
              onToggleAttach={handleToggleAttach}
            />
          ))
        )}
      </main>
    </div>
  );
}
