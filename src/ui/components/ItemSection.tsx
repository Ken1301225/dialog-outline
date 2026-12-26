import React, { useMemo, useState } from 'react';
import { computeDropIndex, type DropPlacement } from '../../shared/reorder.js';
import type {
  ConfirmItem,
  ForkItem,
  GoalCard,
  ItemGroup,
  ItemKind,
  TodoItem,
  UiAction,
} from '../../shared/types.js';
import { DetailBlock } from './DetailBlock.js';
import { InlineEdit } from './InlineEdit.js';

export interface AttachedItemRef {
  key: string;
  label: string;
  text: string;
}

type SectionEntry = TodoItem | ConfirmItem | ForkItem;

type RenderBlock =
  | { type: 'item'; item: SectionEntry; flatIndex: number }
  | { type: 'group'; group: ItemGroup; members: Array<{ item: SectionEntry; flatIndex: number }> };

interface ItemSectionProps {
  goal: GoalCard;
  kind: ItemKind;
  allGoals: GoalCard[];
  canSendMessage: boolean;
  canUpdateContext: boolean;
  attachedKeys: Set<string>;
  onMutate: (action: UiAction) => Promise<unknown>;
  onDiscussTodo: (goal: GoalCard, todo: TodoItem) => Promise<void>;
  onBranchAndDiscussFork: (goal: GoalCard, fork: ForkItem) => Promise<void>;
  onOpenPlan: (goal: GoalCard, confirm: ConfirmItem) => Promise<void>;
  onRequestAiPlan: (goal: GoalCard, selectedConfirms: ConfirmItem[], title: string) => Promise<void>;
  onRequestAiGroup: (
    goal: GoalCard,
    kind: ItemKind,
    selectedItems: Array<{ id: string; text: string; detail?: string }>,
    suggestedTitle: string,
  ) => Promise<void>;
  onJumpToGoal: (goalId: string) => void;
  onToggleAttach: (item: AttachedItemRef) => void;
}

const SECTION_META: Record<ItemKind, { title: string; placeholder: string }> = {
  todo: { title: 'TODO', placeholder: '+ Add brief TODO summary...' },
  confirm: { title: 'CONFIRM', placeholder: '+ Add brief consensus summary...' },
  fork: { title: 'FORK', placeholder: '+ Add brief concurrent / branch idea...' },
};

function shortenLabel(prefix: string, text: string): string {
  const clean = text.trim();
  return clean.length > 36 ? `${prefix}: ${clean.slice(0, 35)}…` : `${prefix}: ${clean}`;
}

function buildItemAttachText(
  goal: GoalCard,
  prefix: string,
  itemId: string,
  itemText: string,
  detail?: string,
): string {
  const base = `[Dialog Outline — GOAL ${goal.id}: "${goal.title}"] ${prefix} (${itemId}): ${itemText}`;
  return detail ? `${base}\nDetails: ${detail}` : base;
}

export function ItemSection({
  goal,
  kind,
  allGoals,
  canSendMessage,
  canUpdateContext,
  attachedKeys,
  onMutate,
  onDiscussTodo,
  onBranchAndDiscussFork,
  onOpenPlan,
  onRequestAiPlan,
  onRequestAiGroup,
  onJumpToGoal,
  onToggleAttach,
}: ItemSectionProps) {
  const [draft, setDraft] = useState('');
  const [showAddDetail, setShowAddDetail] = useState(false);
  const [draftDetail, setDraftDetail] = useState('');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ itemId: string; placement: DropPlacement } | null>(
    null,
  );
  const [editingItemId, setEditingItemId] = useState<string | null>(null);

  // Plan builder (CONFIRM only)
  const [makingPlan, setMakingPlan] = useState(false);
  const [selectedConfirmIds, setSelectedConfirmIds] = useState<string[]>([]);
  const [planTitle, setPlanTitle] = useState('');

  // Group / folder builder (TODO, CONFIRM, FORK)
  const [grouping, setGrouping] = useState(false);
  const [selectedGroupItemIds, setSelectedGroupItemIds] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState('');

  const meta = SECTION_META[kind];

  const items: SectionEntry[] =
    kind === 'todo' ? goal.todos : kind === 'confirm' ? goal.confirms : goal.forks;
  const sectionIds = useMemo(() => items.map((it) => it.id), [items]);
  const itemsCount = sectionIds.length;
  const canReorder = itemsCount > 1;

  const regularConfirms = useMemo(
    () => (kind === 'confirm' ? goal.confirms.filter((c) => c.kind !== 'plan') : []),
    [goal.confirms, kind],
  );

  const groupableItems = useMemo(
    () =>
      kind === 'confirm'
        ? goal.confirms.filter((c) => c.kind !== 'plan')
        : items,
    [goal.confirms, items, kind],
  );

  const renderBlocks = useMemo<RenderBlock[]>(() => {
    const groupMap = new Map<string, ItemGroup>();
    for (const g of goal.groups ?? []) {
      if (g.kind === kind) groupMap.set(g.id, g);
    }

    const blocks: RenderBlock[] = [];
    const emittedGroups = new Set<string>();

    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      if (item.groupId && groupMap.has(item.groupId)) {
        if (emittedGroups.has(item.groupId)) continue;
        emittedGroups.add(item.groupId);
        const group = groupMap.get(item.groupId)!;
        const members: Array<{ item: SectionEntry; flatIndex: number }> = [];
        for (let j = 0; j < items.length; j++) {
          if (items[j]?.groupId === group.id) {
            members.push({ item: items[j]!, flatIndex: j });
          }
        }
        blocks.push({ type: 'group', group, members });
      } else {
        blocks.push({ type: 'item', item, flatIndex: i });
      }
    }

    return blocks;
  }, [goal.groups, items, kind]);

  const openMakePlan = () => {
    setGrouping(false);
    setSelectedConfirmIds(regularConfirms.map((c) => c.id));
    setPlanTitle(`Plan: ${goal.title}`);
    setMakingPlan(true);
  };

  const openGroupBuilder = () => {
    setMakingPlan(false);
    const ungrouped = groupableItems.filter((it) => !it.groupId);
    const initial = (ungrouped.length >= 2 ? ungrouped : groupableItems).map((it) => it.id);
    setSelectedGroupItemIds(initial);
    setGroupTitle('');
    setGrouping(true);
  };

  const toggleSelectedConfirm = (id: string) => {
    setSelectedConfirmIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectedGroupItem = (id: string) => {
    setSelectedGroupItemIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handlePackPlanLocally = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = planTitle.trim() || `Plan: ${goal.title}`;
    if (selectedConfirmIds.length === 0) return;
    const ids = [...selectedConfirmIds];
    setMakingPlan(false);
    await onMutate({
      type: 'create_plan_from_confirms',
      goalId: goal.id,
      sourceConfirmIds: ids,
      title: cleanTitle,
    });
  };

  const handleAskAiPlan = async () => {
    const cleanTitle = planTitle.trim() || `Plan: ${goal.title}`;
    const selected = regularConfirms.filter((c) => selectedConfirmIds.includes(c.id));
    if (selected.length === 0) return;
    setMakingPlan(false);
    await onRequestAiPlan(goal, selected, cleanTitle);
  };

  const defaultFolderTitle = (): string => {
    const first = groupableItems.find((it) => selectedGroupItemIds.includes(it.id));
    if (first) {
      const short = first.text.length > 36 ? `${first.text.slice(0, 35)}…` : first.text;
      return `${short} (+${Math.max(0, selectedGroupItemIds.length - 1)})`;
    }
    return `${meta.title} group (${selectedGroupItemIds.length})`;
  };

  const handleGroupLocally = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedGroupItemIds.length === 0) return;
    const title = groupTitle.trim() || defaultFolderTitle();
    const ids = [...selectedGroupItemIds];
    setGrouping(false);
    setGroupTitle('');
    await onMutate({
      type: 'group_items',
      goalId: goal.id,
      kind,
      itemIds: ids,
      title,
      folded: true,
    });
  };

  const handleAskAiGroup = async () => {
    const selected = groupableItems.filter((it) => selectedGroupItemIds.includes(it.id));
    if (selected.length === 0) return;
    const suggested = groupTitle.trim();
    setGrouping(false);
    setGroupTitle('');
    await onRequestAiGroup(
      goal,
      kind,
      selected.map((it) => ({ id: it.id, text: it.text, detail: it.detail })),
      suggested,
    );
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    const detail = draftDetail.trim();
    setDraft('');
    setDraftDetail('');
    setShowAddDetail(false);
    await onMutate({
      type: 'add_item',
      goalId: goal.id,
      kind,
      text: trimmed,
      ...(detail ? { detail } : {}),
    });
  };

  const handleReorder = (itemId: string, toIndex: number) => {
    void onMutate({
      type: 'reorder_item',
      goalId: goal.id,
      kind,
      itemId,
      toIndex,
    });
  };

  const makeAttachRef = (itemId: string, itemText: string, detail?: string): AttachedItemRef => {
    const prefix = kind.toUpperCase();
    return {
      key: `${goal.id}:${kind}:${itemId}`,
      label: shortenLabel(prefix, itemText),
      text: buildItemAttachText(goal, prefix, itemId, itemText, detail),
    };
  };

  const makeGroupAttachRef = (
    group: ItemGroup,
    members: Array<{ item: SectionEntry; flatIndex: number }>,
  ): AttachedItemRef => {
    const prefix = kind.toUpperCase();
    const lines = [
      `[Dialog Outline — GOAL ${goal.id}: "${goal.title}"] ${prefix} FOLDER (${group.id}): ${group.title}`,
    ];
    for (const { item } of members) {
      lines.push(`- (${item.id}) ${item.text}`);
      if (item.detail) {
        lines.push(`  Details: ${item.detail}`);
      }
    }
    return {
      key: `${goal.id}:group:${group.id}`,
      label: shortenLabel('FOLDER', group.title),
      text: lines.join('\n'),
    };
  };

  const getRowClassName = (itemId: string, isAttached: boolean): string => {
    const classes = ['item-row'];
    if (isAttached) classes.push('is-attached');
    if (draggingId === itemId) classes.push('is-dragging');
    if (dropTarget && dropTarget.itemId === itemId && draggingId !== itemId) {
      classes.push(dropTarget.placement === 'before' ? 'drop-before' : 'drop-after');
    }
    return classes.join(' ');
  };

  const getDragProps = (itemId: string, index: number) => {
    const draggable = canReorder && editingItemId !== itemId;
    return {
      draggable,
      onDragStart: (e: React.DragEvent<HTMLLIElement>) => {
        if (!draggable) {
          e.preventDefault();
          return;
        }
        setDraggingId(itemId);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', `${goal.id}:${kind}:${itemId}`);
      },
      onDragOver: (e: React.DragEvent<HTMLLIElement>) => {
        if (!draggingId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (draggingId === itemId) {
          if (dropTarget) setDropTarget(null);
          return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const placement: DropPlacement =
          e.clientY - rect.top < rect.height / 2 ? 'before' : 'after';
        if (
          !dropTarget ||
          dropTarget.itemId !== itemId ||
          dropTarget.placement !== placement
        ) {
          setDropTarget({ itemId, placement });
        }
      },
      onDragLeave: (e: React.DragEvent<HTMLLIElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropTarget((prev) => (prev?.itemId === itemId ? null : prev));
        }
      },
      onDrop: (e: React.DragEvent<HTMLLIElement>) => {
        if (!draggingId) return;
        e.preventDefault();
        const fromIndex = sectionIds.indexOf(draggingId);
        const rect = e.currentTarget.getBoundingClientRect();
        const placement: DropPlacement =
          dropTarget?.itemId === itemId
            ? dropTarget.placement
            : e.clientY - rect.top < rect.height / 2
              ? 'before'
              : 'after';
        const movedId = draggingId;
        setDraggingId(null);
        setDropTarget(null);
        if (fromIndex === -1 || movedId === itemId) return;
        const toIndex = computeDropIndex(fromIndex, index, placement);
        if (toIndex !== fromIndex) {
          handleReorder(movedId, toIndex);
        }
      },
      onDragEnd: () => {
        setDraggingId(null);
        setDropTarget(null);
      },
    };
  };

  const renderDragGrip = () => {
    if (!canReorder) return null;
    return (
      <span className="drag-grip" title="Drag to rerank" aria-hidden="true">
        <svg width="8" height="12" viewBox="0 0 8 12" fill="currentColor">
          <circle cx="2" cy="2" r="1.1" />
          <circle cx="6" cy="2" r="1.1" />
          <circle cx="2" cy="6" r="1.1" />
          <circle cx="6" cy="6" r="1.1" />
          <circle cx="2" cy="10" r="1.1" />
          <circle cx="6" cy="10" r="1.1" />
        </svg>
      </span>
    );
  };

  const renderDetailTriangle = (item: SectionEntry) => {
    if (!item.detail) return null;
    const isFolded = item.detailFolded !== false;
    return (
      <button
        type="button"
        className="detail-tri-btn"
        title={isFolded ? 'Unfold details' : 'Fold details'}
        aria-label={isFolded ? 'Unfold details' : 'Fold details'}
        aria-expanded={!isFolded}
        onClick={(e) => {
          e.stopPropagation();
          void onMutate({
            type: 'toggle_item_detail',
            goalId: goal.id,
            kind,
            itemId: item.id,
          });
        }}
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 12 12"
          fill="currentColor"
          className={isFolded ? 'detail-tri' : 'detail-tri expanded'}
        >
          <path d="M4 2.2L9.2 6 4 9.8V2.2Z" />
        </svg>
      </button>
    );
  };

  const renderDetailContent = (item: SectionEntry) => {
    if (!item.detail || item.detailFolded !== false) return null;
    return (
      <DetailBlock
        detail={item.detail}
        onEditingChange={(ed) => setEditingItemId(ed ? item.id : null)}
        onSave={(nextDetail) =>
          void onMutate({
            type: 'update_item',
            goalId: goal.id,
            kind,
            itemId: item.id,
            detail: nextDetail,
          })
        }
      />
    );
  };

  const renderRemoveFromFolderButton = (item: SectionEntry) => {
    if (!item.groupId) return null;
    return (
      <button
        type="button"
        className="icon-btn"
        title="Remove from folder"
        aria-label="Remove bullet from folder"
        onClick={() =>
          void onMutate({
            type: 'remove_from_group',
            goalId: goal.id,
            kind,
            itemId: item.id,
          })
        }
      >
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
          <path
            d="M6.5 4.5L3 8l3.5 3.5M3.5 8H12"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    );
  };

  const renderReorderControls = (itemId: string, index: number) => {
    if (!canReorder) return null;
    const kindLabel = kind.toUpperCase();
    return (
      <>
        {index >= 2 && (
          <button
            type="button"
            className="icon-btn"
            title={`Move ${kindLabel} to top (#1)`}
            aria-label={`Move ${kindLabel} to top`}
            onClick={() => handleReorder(itemId, 0)}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
              <path
                d="M3.5 3.5h9M8 13V6M5 8.5L8 5.5l3 3"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        <span className="reorder-stepper">
          <button
            type="button"
            className="step-btn"
            disabled={index === 0}
            title="Move up (Shift+click: top)"
            aria-label={`Move ${kindLabel} up`}
            onClick={(e) => handleReorder(itemId, e.shiftKey ? 0 : index - 1)}
          >
            <svg width="9" height="7" viewBox="0 0 10 8" fill="none">
              <path
                d="M2 6l3-3.5L8 6"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className="step-btn"
            disabled={index === itemsCount - 1}
            title="Move down (Shift+click: bottom)"
            aria-label={`Move ${kindLabel} down`}
            onClick={(e) => handleReorder(itemId, e.shiftKey ? itemsCount - 1 : index + 1)}
          >
            <svg width="9" height="7" viewBox="0 0 10 8" fill="none">
              <path
                d="M2 2l3 3.5L8 2"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </span>
      </>
    );
  };

  const renderTodoRow = (todo: TodoItem, index: number) => {
    const attachRef = makeAttachRef(todo.id, todo.text, todo.detail);
    const isAttached = attachedKeys.has(attachRef.key);

    return (
      <li
        key={todo.id}
        className={getRowClassName(todo.id, isAttached)}
        {...getDragProps(todo.id, index)}
      >
        {renderDragGrip()}
        <span className="item-leading">
          <input
            type="checkbox"
            className="todo-checkbox"
            checked={todo.done}
            aria-label={`Mark TODO "${todo.text}" done`}
            onChange={(e) =>
              void onMutate({
                type: 'toggle_todo',
                goalId: goal.id,
                itemId: todo.id,
                done: e.target.checked,
              })
            }
          />
        </span>
        <div className="item-main">
          <div className="item-headline">
            {renderDetailTriangle(todo)}
            <InlineEdit
              value={todo.text}
              className={`item-text${todo.done ? ' is-done' : ''}`}
              onEditingChange={(ed) => setEditingItemId(ed ? todo.id : null)}
              onSave={(next) =>
                void onMutate({
                  type: 'update_item',
                  goalId: goal.id,
                  kind: 'todo',
                  itemId: todo.id,
                  text: next,
                })
              }
            />
          </div>
          {renderDetailContent(todo)}
        </div>
        <div className="item-actions">
          {renderRemoveFromFolderButton(todo)}
          {renderReorderControls(todo.id, index)}
          <button
            type="button"
            className="icon-btn success"
            title="Resolve TODO and add to CONFIRM"
            aria-label="Promote TODO to CONFIRM"
            onClick={() =>
              void onMutate({
                type: 'promote_todo_to_confirm',
                goalId: goal.id,
                itemId: todo.id,
              })
            }
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
              <path
                d="M2.5 8h7M6.5 5l3 3-3 3M11.5 5.5l1.5 1.5 2-2.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          {canSendMessage && (
            <button
              type="button"
              className="icon-btn"
              title="Discuss this TODO in chat"
              aria-label="Discuss TODO in chat"
              onClick={() => void onDiscussTodo(goal, todo)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M2.5 3.5h11v7.5H6l-3.5 2.5V3.5Z"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          {canUpdateContext && (
            <button
              type="button"
              className={`icon-btn${isAttached ? ' active' : ''}`}
              title={isAttached ? 'Detach from next message' : 'Attach to next message'}
              aria-label="Attach TODO to next message"
              onClick={() => onToggleAttach(attachRef)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M11.5 4.8L6.2 10.1a1.75 1.75 0 1 1-2.5-2.5l5.8-5.8a3 3 0 1 1 4.2 4.2l-5.8 5.8a4.2 4.2 0 0 1-6-6L7 0.7"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="icon-btn danger"
            title="Delete TODO"
            aria-label="Delete TODO"
            onClick={() =>
              void onMutate({
                type: 'delete_item',
                goalId: goal.id,
                kind: 'todo',
                itemId: todo.id,
              })
            }
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </li>
    );
  };

  const renderConfirmRow = (confirm: ConfirmItem, index: number) => {
    const isPlan = confirm.kind === 'plan';
    const previewText = confirm.planContent?.trim() || confirm.planPreview?.trim();
    const attachRef: AttachedItemRef = isPlan
      ? {
          key: `${goal.id}:confirm:${confirm.id}`,
          label: shortenLabel('PLAN', confirm.text),
          text: [
            `[Dialog Outline — GOAL ${goal.id}: "${goal.title}"] PLAN (${confirm.id}): ${confirm.text}`,
            confirm.planUri ? `URI: ${confirm.planUri}` : '',
            previewText ? `\n${previewText}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        }
      : makeAttachRef(confirm.id, confirm.text, confirm.detail);
    const isAttached = attachedKeys.has(attachRef.key);

    if (isPlan) {
      const isFolded = confirm.folded !== false;
      return (
        <li
          key={confirm.id}
          className={`${getRowClassName(confirm.id, isAttached)} is-plan`}
          {...getDragProps(confirm.id, index)}
        >
          {renderDragGrip()}
          <button
            type="button"
            className="plan-fold-btn"
            title={isFolded ? 'Unfold plan preview' : 'Fold plan preview'}
            aria-label={isFolded ? 'Unfold plan preview' : 'Fold plan preview'}
            aria-expanded={!isFolded}
            onClick={() =>
              void onMutate({ type: 'toggle_confirm_fold', goalId: goal.id, itemId: confirm.id })
            }
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 16 16"
              fill="none"
              className={isFolded ? 'plan-chevron' : 'plan-chevron expanded'}
            >
              <path
                d="M6 4l4 4-4 4"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <div className="item-main">
            <div className="plan-row-header">
              <span className="plan-badge">PLAN</span>
              <button
                type="button"
                className="plan-open-link"
                title="Open plan in side pane"
                onClick={() => void onOpenPlan(goal, confirm)}
              >
                {confirm.text}
              </button>
              {confirm.sourceConfirmCount !== undefined && confirm.sourceConfirmCount > 0 && (
                <span className="plan-count-hint">({confirm.sourceConfirmCount})</span>
              )}
            </div>
            {!isFolded && previewText && (
              <div className="plan-inline-preview">
                <pre className="plan-inline-text">{previewText}</pre>
                <button
                  type="button"
                  className="btn btn-ghost btn-tiny"
                  onClick={() => void onOpenPlan(goal, confirm)}
                >
                  Open full plan →
                </button>
              </div>
            )}
          </div>
          <div className="item-actions">
            {renderReorderControls(confirm.id, index)}
            <button
              type="button"
              className="icon-btn"
              title="Open plan in side pane"
              aria-label="Open plan in side pane"
              onClick={() => void onOpenPlan(goal, confirm)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M5 11L11.5 4.5M6.5 4.5h5V9.5M3.5 5.5v7h7"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            {canUpdateContext && (
              <button
                type="button"
                className={`icon-btn${isAttached ? ' active' : ''}`}
                title={isAttached ? 'Detach plan from next message' : 'Attach plan to next message'}
                aria-label="Attach plan to next message"
                onClick={() => onToggleAttach(attachRef)}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M11.5 4.8L6.2 10.1a1.75 1.75 0 1 1-2.5-2.5l5.8-5.8a3 3 0 1 1 4.2 4.2l-5.8 5.8a4.2 4.2 0 0 1-6-6L7 0.7"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            )}
            <button
              type="button"
              className="icon-btn danger"
              title="Delete plan entry"
              aria-label="Delete plan entry"
              onClick={() =>
                void onMutate({
                  type: 'delete_item',
                  goalId: goal.id,
                  kind: 'confirm',
                  itemId: confirm.id,
                })
              }
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                <path
                  d="M4 4l8 8M12 4l-8 8"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </div>
        </li>
      );
    }

    return (
      <li
        key={confirm.id}
        className={getRowClassName(confirm.id, isAttached)}
        {...getDragProps(confirm.id, index)}
      >
        {renderDragGrip()}
        <span className="item-leading confirm-bullet" aria-hidden="true">
          ✓
        </span>
        <div className="item-main">
          <div className="item-headline">
            {renderDetailTriangle(confirm)}
            <InlineEdit
              value={confirm.text}
              className="item-text"
              onEditingChange={(ed) => setEditingItemId(ed ? confirm.id : null)}
              onSave={(next) =>
                void onMutate({
                  type: 'update_item',
                  goalId: goal.id,
                  kind: 'confirm',
                  itemId: confirm.id,
                  text: next,
                })
              }
            />
          </div>
          {renderDetailContent(confirm)}
        </div>
        <div className="item-actions">
          {renderRemoveFromFolderButton(confirm)}
          {renderReorderControls(confirm.id, index)}
          {canUpdateContext && (
            <button
              type="button"
              className={`icon-btn${isAttached ? ' active' : ''}`}
              title={isAttached ? 'Detach from next message' : 'Attach to next message'}
              aria-label="Attach CONFIRM to next message"
              onClick={() => onToggleAttach(attachRef)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M11.5 4.8L6.2 10.1a1.75 1.75 0 1 1-2.5-2.5l5.8-5.8a3 3 0 1 1 4.2 4.2l-5.8 5.8a4.2 4.2 0 0 1-6-6L7 0.7"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="icon-btn danger"
            title="Delete CONFIRM"
            aria-label="Delete CONFIRM"
            onClick={() =>
              void onMutate({
                type: 'delete_item',
                goalId: goal.id,
                kind: 'confirm',
                itemId: confirm.id,
              })
            }
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </li>
    );
  };

  const renderForkRow = (fork: ForkItem, index: number) => {
    const attachRef = makeAttachRef(fork.id, fork.text, fork.detail);
    const isAttached = attachedKeys.has(attachRef.key);
    const promotedGoal = fork.promotedGoalId
      ? allGoals.find((g) => g.id === fork.promotedGoalId)
      : undefined;

    return (
      <li
        key={fork.id}
        className={getRowClassName(fork.id, isAttached)}
        {...getDragProps(fork.id, index)}
      >
        {renderDragGrip()}
        <span className="item-leading fork-bullet" aria-hidden="true">
          ⑂
        </span>
        <div className="item-main">
          <div className="item-headline">
            {renderDetailTriangle(fork)}
            <InlineEdit
              value={fork.text}
              className={`item-text${fork.status === 'dismissed' ? ' is-dismissed' : ''}`}
              onEditingChange={(ed) => setEditingItemId(ed ? fork.id : null)}
              onSave={(next) =>
                void onMutate({
                  type: 'update_item',
                  goalId: goal.id,
                  kind: 'fork',
                  itemId: fork.id,
                  text: next,
                })
              }
            />
          </div>
          {renderDetailContent(fork)}
          {fork.status === 'promoted' && promotedGoal && (
            <button
              type="button"
              className="fork-promoted-chip"
              onClick={() => onJumpToGoal(promotedGoal.id)}
            >
              → Opened as {promotedGoal.id}: {promotedGoal.title}
            </button>
          )}
        </div>
        <div className="item-actions">
          {renderRemoveFromFolderButton(fork)}
          {renderReorderControls(fork.id, index)}
          {fork.status !== 'promoted' && canSendMessage && (
            <button
              type="button"
              className="icon-btn"
              title="Branch into new active GOAL and discuss in chat"
              aria-label="Branch FORK into GOAL and discuss"
              onClick={() => void onBranchAndDiscussFork(goal, fork)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M4.5 11.5L11.5 4.5M6 4.5h5.5V10"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          {fork.status !== 'promoted' && (
            <button
              type="button"
              className="icon-btn"
              title="Promote to new active GOAL card only (no chat message)"
              aria-label="Promote FORK to GOAL card"
              onClick={() =>
                void onMutate({
                  type: 'promote_fork',
                  goalId: goal.id,
                  forkId: fork.id,
                })
              }
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M4 3v5.5A2.5 2.5 0 0 0 6.5 11H12M9.5 8.5L12 11l-2.5 2.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          {canUpdateContext && (
            <button
              type="button"
              className={`icon-btn${isAttached ? ' active' : ''}`}
              title={isAttached ? 'Detach from next message' : 'Attach to next message'}
              aria-label="Attach FORK to next message"
              onClick={() => onToggleAttach(attachRef)}
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M11.5 4.8L6.2 10.1a1.75 1.75 0 1 1-2.5-2.5l5.8-5.8a3 3 0 1 1 4.2 4.2l-5.8 5.8a4.2 4.2 0 0 1-6-6L7 0.7"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
          {fork.status !== 'promoted' && (
            <button
              type="button"
              className="icon-btn"
              title={fork.status === 'dismissed' ? 'Restore FORK' : 'Dismiss FORK'}
              aria-label={fork.status === 'dismissed' ? 'Restore FORK' : 'Dismiss FORK'}
              onClick={() =>
                void onMutate({
                  type: 'dismiss_fork',
                  goalId: goal.id,
                  forkId: fork.id,
                })
              }
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                <path
                  d="M3 8h10"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="icon-btn danger"
            title="Delete FORK"
            aria-label="Delete FORK"
            onClick={() =>
              void onMutate({
                type: 'delete_item',
                goalId: goal.id,
                kind: 'fork',
                itemId: fork.id,
              })
            }
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
              <path
                d="M4 4l8 8M12 4l-8 8"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
      </li>
    );
  };

  const renderEntry = (item: SectionEntry, index: number) => {
    if (kind === 'todo') return renderTodoRow(item as TodoItem, index);
    if (kind === 'confirm') return renderConfirmRow(item as ConfirmItem, index);
    return renderForkRow(item as ForkItem, index);
  };

  const renderGroupBlock = (
    group: ItemGroup,
    members: Array<{ item: SectionEntry; flatIndex: number }>,
  ) => {
    const groupAttachRef = makeGroupAttachRef(group, members);
    const isGroupAttached = attachedKeys.has(groupAttachRef.key);
    const doneTodosCount =
      kind === 'todo'
        ? members.filter(({ item }) => (item as TodoItem).done).length
        : 0;
    const countLabel =
      kind === 'todo' ? `${doneTodosCount}/${members.length}` : `${members.length}`;

    return (
      <li
        key={`group-${group.id}`}
        className={`item-group-card${isGroupAttached ? ' is-attached' : ''}`}
      >
        <div
          className="item-group-header"
          role="button"
          tabIndex={0}
          aria-expanded={!group.folded}
          onClick={() =>
            void onMutate({ type: 'toggle_group_fold', goalId: goal.id, groupId: group.id })
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              void onMutate({ type: 'toggle_group_fold', goalId: goal.id, groupId: group.id });
            }
          }}
        >
          <svg
            width="11"
            height="11"
            viewBox="0 0 12 12"
            fill="currentColor"
            className={group.folded ? 'detail-tri' : 'detail-tri expanded'}
          >
            <path d="M4 2.2L9.2 6 4 9.8V2.2Z" />
          </svg>
          <svg
            width="13"
            height="13"
            viewBox="0 0 16 16"
            fill="none"
            className="folder-icon"
            aria-hidden="true"
          >
            <path
              d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12V4.5Z"
              stroke="currentColor"
              strokeWidth="1.35"
              strokeLinejoin="round"
            />
          </svg>
          <InlineEdit
            value={group.title}
            className="item-group-title"
            stopClickPropagation
            onSave={(next) =>
              void onMutate({
                type: 'rename_group',
                goalId: goal.id,
                groupId: group.id,
                title: next,
              })
            }
          />
          <span className="item-group-count">({countLabel})</span>
          <div className="item-group-actions" onClick={(e) => e.stopPropagation()}>
            {canUpdateContext && (
              <button
                type="button"
                className={`icon-btn${isGroupAttached ? ' active' : ''}`}
                title={
                  isGroupAttached
                    ? 'Detach folder from next message'
                    : 'Attach folder and all its bullets to next message'
                }
                aria-label="Attach folder to next message"
                onClick={() => onToggleAttach(groupAttachRef)}
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
                  <path
                    d="M11.5 4.8L6.2 10.1a1.75 1.75 0 1 1-2.5-2.5l5.8-5.8a3 3 0 1 1 4.2 4.2l-5.8 5.8a4.2 4.2 0 0 1-6-6L7 0.7"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-tiny"
              title="Ungroup folder back into flat bullets (keeps all bullets unchanged)"
              onClick={() =>
                void onMutate({
                  type: 'ungroup_items',
                  goalId: goal.id,
                  groupId: group.id,
                })
              }
            >
              Ungroup
            </button>
          </div>
        </div>
        {!group.folded && (
          <ul className="item-list item-group-body">
            {members.map(({ item, flatIndex }) => renderEntry(item, flatIndex))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <section className={`item-section ${kind}`}>
      <div className="section-header">
        <span className={`section-label ${kind}`}>
          {meta.title}
          <span className="section-count">({itemsCount})</span>
        </span>
        <div className="section-header-actions">
          {groupableItems.length >= 2 && (
            <button
              type="button"
              className={`btn btn-ghost btn-tiny${grouping ? ' is-active-toggle' : ''}`}
              title={`Group ${meta.title} bullets into a collapsible folder without changing the bullets`}
              onClick={() => (grouping ? setGrouping(false) : openGroupBuilder())}
            >
              Group
            </button>
          )}
          {kind === 'confirm' && regularConfirms.length > 0 && (
            <button
              type="button"
              className={`btn btn-ghost btn-tiny${makingPlan ? ' is-active-toggle' : ''}`}
              title="Turn selected CONFIRM bullets into a folded Plan entry"
              onClick={() => (makingPlan ? setMakingPlan(false) : openMakePlan())}
            >
              Make Plan
            </button>
          )}
        </div>
      </div>

      {grouping && groupableItems.length >= 2 && (
        <form className="group-builder" onSubmit={handleGroupLocally}>
          <div className="plan-builder-title">
            Select {meta.title} bullets to put in a folder (original bullets stay unchanged):
          </div>
          <div className="plan-builder-list">
            {groupableItems.map((it) => (
              <label key={it.id} className="plan-builder-check">
                <input
                  type="checkbox"
                  checked={selectedGroupItemIds.includes(it.id)}
                  onChange={() => toggleSelectedGroupItem(it.id)}
                />
                <span>{it.text}</span>
              </label>
            ))}
          </div>
          <input
            className="text-input"
            value={groupTitle}
            onChange={(e) => setGroupTitle(e.target.value)}
            placeholder="Folder name summarizing these bullets (optional for AI)"
            aria-label="Folder name"
          />
          <div className="plan-builder-actions">
            <button type="button" className="btn btn-tiny" onClick={() => setGrouping(false)}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-tiny"
              disabled={selectedGroupItemIds.length === 0}
              title="Create folded folder immediately without modifying bullets"
            >
              Group Locally
            </button>
            {canSendMessage && (
              <button
                type="button"
                className="btn btn-primary btn-tiny"
                disabled={selectedGroupItemIds.length === 0}
                title="Ask assistant in chat to summarize a folder name and group selected bullets"
                onClick={() => void handleAskAiGroup()}
              >
                Ask AI to Name &amp; Group
              </button>
            )}
          </div>
        </form>
      )}

      {kind === 'confirm' && makingPlan && regularConfirms.length > 0 && (
        <form className="plan-builder" onSubmit={handlePackPlanLocally}>
          <div className="plan-builder-title">
            Select CONFIRM bullets to include (only checked items will be cleaned):
          </div>
          <div className="plan-builder-list">
            {regularConfirms.map((c) => (
              <label key={c.id} className="plan-builder-check">
                <input
                  type="checkbox"
                  checked={selectedConfirmIds.includes(c.id)}
                  onChange={() => toggleSelectedConfirm(c.id)}
                />
                <span>{c.text}</span>
              </label>
            ))}
          </div>
          <input
            className="text-input"
            value={planTitle}
            onChange={(e) => setPlanTitle(e.target.value)}
            placeholder="Plan title"
            aria-label="Plan title"
          />
          <div className="plan-builder-actions">
            <button type="button" className="btn btn-tiny" onClick={() => setMakingPlan(false)}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-tiny"
              disabled={selectedConfirmIds.length === 0}
              title="Pack checked confirms into a folded plan immediately"
            >
              Pack Locally
            </button>
            {canSendMessage && (
              <button
                type="button"
                className="btn btn-primary btn-tiny"
                disabled={selectedConfirmIds.length === 0}
                title="Ask assistant in chat to synthesize a full plan and fold checked confirms"
                onClick={() => void handleAskAiPlan()}
              >
                Ask AI to Make Plan
              </button>
            )}
          </div>
        </form>
      )}

      {itemsCount > 0 && (
        <ul className="item-list">
          {renderBlocks.map((block) =>
            block.type === 'group'
              ? renderGroupBlock(block.group, block.members)
              : renderEntry(block.item, block.flatIndex),
          )}
        </ul>
      )}

      <form className="add-item-wrap" onSubmit={handleAdd}>
        <div className="add-item-form">
          <input
            className="add-item-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={meta.placeholder}
            aria-label={`Add ${meta.title}`}
          />
          <button
            type="button"
            className={`btn btn-ghost btn-tiny add-detail-toggle${showAddDetail ? ' is-active-toggle' : ''}`}
            title="Attach folded numbers/details to this new item"
            onClick={() => setShowAddDetail((v) => !v)}
          >
            + detail
          </button>
        </div>
        {showAddDetail && (
          <textarea
            className="detail-textarea add-detail-textarea"
            rows={2}
            value={draftDetail}
            onChange={(e) => setDraftDetail(e.target.value)}
            placeholder="Concrete numbers, hyperparams, or specifics (folded behind ▸)..."
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void handleAdd(e);
              }
            }}
          />
        )}
      </form>
    </section>
  );
}
