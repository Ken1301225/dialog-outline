import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BoardPayload,
  ConfirmItem,
  ConversationBoard,
  ConversationSummary,
  ForkItem,
  GoalCard as GoalCardModel,
  ItemKind,
  TodoItem,
  UiAction,
} from '../shared/types.js';
import { applyUiAction } from '../store/board-store.js';
import { extractPayload, extractToolErrorText, outlineBridge } from './bridge.js';
import { GoalCard } from './components/GoalCard.js';
import type { AttachedItemRef } from './components/ItemSection.js';
import { PlanViewer } from './components/PlanViewer.js';

function collectValidKeys(board: ConversationBoard): Set<string> {
  const keys = new Set<string>();
  for (const goal of board.goals) {
    keys.add(`${goal.id}:goal`);
    for (const g of goal.groups ?? []) keys.add(`${goal.id}:group:${g.id}`);
    for (const t of goal.todos) keys.add(`${goal.id}:todo:${t.id}`);
    for (const c of goal.confirms) keys.add(`${goal.id}:confirm:${c.id}`);
    for (const f of goal.forks) keys.add(`${goal.id}:fork:${f.id}`);
  }
  return keys;
}

interface NewGoalFormProps {
  placeholder: string;
  autoFocus?: boolean;
  onSubmit: (title: string) => void;
  onCancel?: () => void;
}

function NewGoalForm({ placeholder, autoFocus = false, onSubmit, onCancel }: NewGoalFormProps) {
  const [title, setTitle] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = title.trim();
    if (!clean) return;
    setTitle('');
    onSubmit(clean);
  };

  return (
    <form className="new-goal-form" onSubmit={handleSubmit}>
      <input
        className="text-input"
        autoFocus={autoFocus}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={placeholder}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onCancel) {
            setTitle('');
            onCancel();
          }
        }}
      />
      <button type="submit" className="btn btn-primary" disabled={!title.trim()}>
        Start
      </button>
    </form>
  );
}

export function App() {
  const initialBridge = outlineBridge.getState();
  const [connected, setConnected] = useState(initialBridge.connected);
  const [canSendMessage, setCanSendMessage] = useState(initialBridge.canSendMessage);
  const [canUpdateContext, setCanUpdateContext] = useState(initialBridge.canUpdateContext);
  const [board, setBoard] = useState<ConversationBoard | null>(initialBridge.payload?.board ?? null);
  const [recentConversations, setRecentConversations] = useState<ConversationSummary[]>(
    initialBridge.payload?.recentConversations ?? [],
  );
  const [showSwitcher, setShowSwitcher] = useState(
    Boolean(
      initialBridge.payload?.resolvedFromFallback &&
        (initialBridge.payload.recentConversations?.length ?? 0) > 1,
    ),
  );
  const [attachedItems, setAttachedItems] = useState<AttachedItemRef[]>([]);
  const [creatingGoal, setCreatingGoal] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialBridge.error);
  const [viewingPlan, setViewingPlan] = useState<{ goalId: string; confirmId: string } | null>(
    null,
  );
  const [planContentCache, setPlanContentCache] = useState<Record<string, string>>({});
  const [loadingPlanKey, setLoadingPlanKey] = useState<string | null>(null);

  const boardRef = useRef<ConversationBoard | null>(board);
  boardRef.current = board;
  const mutationQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingMutationsRef = useRef(0);

  const applyPayload = useCallback((payload: BoardPayload) => {
    setBoard(payload.board);
    if (payload.recentConversations) {
      setRecentConversations(payload.recentConversations);
      if (payload.resolvedFromFallback && payload.recentConversations.length > 1) {
        setShowSwitcher(true);
      }
    }
  }, []);

  useEffect(() => {
    const syncFromBridge = (s = outlineBridge.getState()) => {
      setConnected(s.connected);
      setCanSendMessage(s.canSendMessage);
      setCanUpdateContext(s.canUpdateContext);
      if (s.payload) {
        applyPayload(s.payload);
      }
      if (s.error) {
        setErrorMessage(s.error);
      }
    };
    syncFromBridge();
    return outlineBridge.subscribe(syncFromBridge);
  }, [applyPayload]);

  const syncAttachedContext = useCallback(
    async (items: AttachedItemRef[]) => {
      if (!canUpdateContext) return;
      try {
        await outlineBridge.app.updateModelContext({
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
    (action: UiAction): Promise<boolean> => {
      const current = boardRef.current;
      if (!current) return Promise.resolve(false);

      const snapshotBefore = current;
      const conversationId = current.conversationId;

      // Apply optimistic update immediately (<1ms UI response)
      try {
        const optimistic = applyUiAction(current, action);
        boardRef.current = optimistic;
        setBoard(optimistic);
        setErrorMessage(null);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Invalid outline update.');
        return Promise.resolve(false);
      }

      pendingMutationsRef.current += 1;

      const task = mutationQueueRef.current.then(async (): Promise<boolean> => {
        try {
          const result = await outlineBridge.app.callServerTool({
            name: 'ui_mutate',
            arguments: { conversationId, action },
          });
          if (result.isError) {
            const msg = extractToolErrorText(
              result as { content?: Array<Record<string, unknown>> },
              'Could not save change.',
            );
            setErrorMessage(msg);
            if (pendingMutationsRef.current <= 1) {
              boardRef.current = snapshotBefore;
              setBoard(snapshotBefore);
            }
            return false;
          }
          const payload = extractPayload(result);
          if (payload && pendingMutationsRef.current <= 1) {
            boardRef.current = payload.board;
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
          setErrorMessage(err instanceof Error ? err.message : 'Mutation failed.');
          if (pendingMutationsRef.current <= 1) {
            boardRef.current = snapshotBefore;
            setBoard(snapshotBefore);
          }
          return false;
        } finally {
          pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
        }
      });

      mutationQueueRef.current = task.catch(() => false);
      return task;
    },
    [applyPayload, syncAttachedContext],
  );

  const handleSwitchConversation = useCallback(
    async (conversationId: string) => {
      setErrorMessage(null);
      const payload = await outlineBridge.fetchState(conversationId);
      if (payload) {
        boardRef.current = payload.board;
        applyPayload(payload);
        setAttachedItems([]);
        setViewingPlan(null);
        void syncAttachedContext([]);
      } else {
        setErrorMessage('Failed to switch conversation.');
      }
    },
    [applyPayload, syncAttachedContext],
  );

  const handleCreateGoal = useCallback(
    (title: string) => {
      setCreatingGoal(false);
      void handleMutate({ type: 'create_goal', title });
    },
    [handleMutate],
  );

  const handleDiscussTodo = useCallback(
    async (goal: GoalCardModel, todo: TodoItem) => {
      if (!canSendMessage) return;
      const detailSuffix = todo.detail ? `\nDetails: ${todo.detail}` : '';
      try {
        const res = await outlineBridge.app.sendMessage({
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Let's check this TODO under GOAL "${goal.title}" (${goal.id}): ${todo.text}${detailSuffix}`,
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
      if (!ok || !canSendMessage) return;
      const detailSuffix = fork.detail ? `\nDetails: ${fork.detail}` : '';
      try {
        const res = await outlineBridge.app.sendMessage({
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Let's branch into exploring this FORK from "${goal.title}" (${goal.id}): ${fork.text}${detailSuffix}`,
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

  const loadFullPlanContent = useCallback(
    async (goalId: string, confirmId: string): Promise<string | null> => {
      const current = boardRef.current;
      if (!current) return null;
      const cacheKey = `${current.conversationId}:${goalId}:${confirmId}`;
      if (planContentCache[cacheKey]) {
        return planContentCache[cacheKey]!;
      }
      setLoadingPlanKey(cacheKey);
      try {
        const res = await outlineBridge.app.callServerTool({
          name: 'ui_read_plan',
          arguments: {
            conversationId: current.conversationId,
            goalId,
            itemId: confirmId,
          },
        });
        const sc = res.structuredContent as { content?: string } | undefined;
        if (!res.isError && typeof sc?.content === 'string') {
          setPlanContentCache((prev) => ({ ...prev, [cacheKey]: sc.content! }));
          return sc.content;
        }
      } catch {
        // Fallback to planPreview if lazy fetch fails.
      } finally {
        setLoadingPlanKey((prev) => (prev === cacheKey ? null : prev));
      }
      return null;
    },
    [planContentCache],
  );

  const handleOpenPlan = useCallback(
    async (goal: GoalCardModel, confirm: ConfirmItem) => {
      if (confirm.planUri && confirm.planUri.startsWith('file://')) {
        const opened = await outlineBridge.openFileInAuxPane(confirm.planUri);
        if (opened) return;
      }
      setViewingPlan({ goalId: goal.id, confirmId: confirm.id });
      if (!confirm.planContent) {
        void loadFullPlanContent(goal.id, confirm.id);
      }
    },
    [loadFullPlanContent],
  );

  const handleRequestAiPlan = useCallback(
    async (goal: GoalCardModel, selectedConfirms: ConfirmItem[], title: string) => {
      if (!canSendMessage) return;
      const bulletLines = selectedConfirms
        .map((c) => `- (${c.id}) ${c.text}${c.detail ? ` — ${c.detail}` : ''}`)
        .join('\n');
      const idsList = selectedConfirms.map((c) => c.id).join(', ');
      const prompt = [
        `Please turn these confirmed decisions under GOAL "${goal.title}" (${goal.id}) into a concrete plan titled "${title}":`,
        bulletLines,
        '',
        `After creating the plan (write a markdown file if we have a workspace), update Dialog Outline using create_plan_from_confirms with goalId "${goal.id}", sourceConfirmIds [${idsList}], title "${title}", planPath (if written), and planContent so only those confirmed bullets are cleaned and the folded plan is appended to CONFIRM.`,
      ].join('\n');

      try {
        const res = await outlineBridge.app.sendMessage({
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

  const handleRequestAiGroup = useCallback(
    async (
      goal: GoalCardModel,
      kind: ItemKind,
      selectedItems: Array<{ id: string; text: string; detail?: string }>,
      suggestedTitle: string,
    ) => {
      if (!canSendMessage) return;
      const kindUpper = kind.toUpperCase();
      const bulletLines = selectedItems
        .map((it) => `- (${it.id}) ${it.text}${it.detail ? ` [detail: ${it.detail}]` : ''}`)
        .join('\n');
      const idsList = selectedItems.map((it) => it.id).join(', ');
      const titleHint = suggestedTitle
        ? ` Suggested title hint: "${suggestedTitle}".`
        : '';
      const prompt = [
        `Please group these ${kindUpper} bullets under GOAL "${goal.title}" (${goal.id}) into a collapsible folder with a concise summary title.${titleHint}`,
        bulletLines,
        '',
        `Call Dialog Outline's group_items operation with goalId "${goal.id}", kind "${kind}", itemIds [${idsList}], and your concise summary title. Do NOT modify or rewrite any of the original bullets.`,
      ].join('\n');

      try {
        const res = await outlineBridge.app.sendMessage({
          role: 'user',
          content: [{ type: 'text', text: prompt }],
        });
        if (res.isError) {
          setErrorMessage('Could not send Group request to chat.');
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to send chat message.');
      }
    },
    [canSendMessage],
  );

  const handleJumpToGoal = useCallback(
    (goalId: string) => {
      const target = boardRef.current?.goals.find((g) => g.id === goalId);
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
    [handleMutate],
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
    const cacheKey = `${board.conversationId}:${goal.id}:${confirm.id}`;
    return {
      goal,
      confirm,
      content: planContentCache[cacheKey] ?? confirm.planContent ?? confirm.planPreview ?? null,
      loading: loadingPlanKey === cacheKey,
    };
  }, [board, loadingPlanKey, planContentCache, viewingPlan]);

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
              disabled={!board}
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
          <NewGoalForm
            autoFocus
            placeholder="What are we designing? (auto-folds older goals)"
            onSubmit={handleCreateGoal}
            onCancel={() => setCreatingGoal(false)}
          />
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
            content={activePlanView.content}
            loading={activePlanView.loading}
            canUpdateContext={canUpdateContext}
            isAttached={attachedKeys.has(
              `${activePlanView.goal.id}:confirm:${activePlanView.confirm.id}`,
            )}
            onBack={() => setViewingPlan(null)}
            onToggleAttach={() => {
              const { goal, confirm, content } = activePlanView;
              const shortText =
                confirm.text.length > 36 ? `${confirm.text.slice(0, 35)}…` : confirm.text;
              handleToggleAttach({
                key: `${goal.id}:confirm:${confirm.id}`,
                label: `PLAN: ${shortText}`,
                text: [
                  `[Dialog Outline — GOAL ${goal.id}: "${goal.title}"] PLAN (${confirm.id}): ${confirm.text}`,
                  confirm.planUri ? `URI: ${confirm.planUri}` : '',
                  content ? `\n${content}` : '',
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
            <NewGoalForm
              placeholder="Start a GOAL manually..."
              onSubmit={handleCreateGoal}
            />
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
              onRequestAiGroup={handleRequestAiGroup}
              onJumpToGoal={handleJumpToGoal}
              onToggleAttach={handleToggleAttach}
            />
          ))
        )}
      </main>
    </div>
  );
}
