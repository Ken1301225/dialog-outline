import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { handleHookEvent } from '../src/hook/sync-hook.js';
import { createDialogOutlineServer, UI_RESOURCE_URI } from '../src/server/mcp-server.js';
import type { BoardPayload } from '../src/shared/types.js';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dialog-outline-mcp-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function connectTestPair(dataDir: string, htmlPath: string) {
  const server = createDialogOutlineServer({ dataDir, htmlPath });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { server, client };
}

describe('Dialog Outline MCP Server', () => {
  it('registers expected tool metadata (aux_pane only, app-only visibility) and UI resource', async () => {
    const dir = makeTempDir();
    const htmlPath = path.join(dir, 'app.html');
    fs.writeFileSync(htmlPath, '<!doctype html><html><body>Dialog Outline Test</body></html>');

    const { client } = await connectTestPair(dir, htmlPath);
    const { tools } = await client.listTools();

    const syncTool = tools.find((t) => t.name === 'dialog_outline_sync');
    expect(syncTool).toBeDefined();
    expect(syncTool?._meta).toEqual({
      ui: { resourceUri: UI_RESOURCE_URI },
      'com.google.antigravity/ui': {
        entrypoints: [{ type: 'aux_pane', title: 'Dialog Outline' }],
      },
    });

    const readTool = tools.find((t) => t.name === 'dialog_outline_read');
    expect(readTool).toBeDefined();
    expect(readTool?._meta).toBeUndefined();

    const uiGetState = tools.find((t) => t.name === 'ui_get_state');
    expect(uiGetState?._meta).toEqual({ ui: { visibility: ['app'] } });

    const uiMutate = tools.find((t) => t.name === 'ui_mutate');
    expect(uiMutate?._meta).toEqual({ ui: { visibility: ['app'] } });

    const res = await client.readResource({ uri: UI_RESOURCE_URI });
    expect(res.contents[0]).toMatchObject({
      uri: UI_RESOURCE_URI,
      mimeType: 'text/html;profile=mcp-app',
    });
    expect('text' in res.contents[0]! ? res.contents[0].text : '').toContain('Dialog Outline Test');

    await client.close();
  });

  it('handles empty {} entrypoint call cleanly and runs full agent -> UI -> hook round-trip', async () => {
    const dir = makeTempDir();
    const htmlPath = path.join(dir, 'app.html');
    fs.writeFileSync(htmlPath, '<!doctype html><html><body>OK</body></html>');

    // Simulate SessionStart recording the active conversation
    handleHookEvent({ hookEventName: 'SessionStart', conversationId: 'conv-e2e' }, dir);

    const { client } = await connectTestPair(dir, htmlPath);

    // 1. Manual "+" launch passes {}
    const emptyOpen = await client.callTool({ name: 'dialog_outline_sync', arguments: {} });
    expect(emptyOpen.isError).toBeFalsy();
    const openPayload = emptyOpen.structuredContent as BoardPayload;
    expect(openPayload.board.conversationId).toBe('conv-e2e');
    expect(openPayload.board.goals).toEqual([]);

    // 2. Agent creates a GOAL and adds TODO, CONFIRM, FORK
    const synced = await client.callTool({
      name: 'dialog_outline_sync',
      arguments: {
        conversationId: 'conv-e2e',
        operations: [
          { type: 'start_goal', title: 'Side-pane plugin' },
          {
            type: 'add_items',
            todos: ['Check CSP rules'],
            confirms: ['Side pane only'],
            forks: ['Keyboard shortcuts'],
          },
        ],
      },
    });
    expect(synced.isError).toBeFalsy();
    const syncedPayload = synced.structuredContent as BoardPayload;
    expect(syncedPayload.board.goals).toHaveLength(1);
    expect(syncedPayload.board.activeGoalId).toBe('g1');

    // 3. User mutates in UI: check TODO and promote FORK into new active GOAL
    await client.callTool({
      name: 'ui_mutate',
      arguments: {
        conversationId: 'conv-e2e',
        action: { type: 'toggle_todo', goalId: 'g1', itemId: 't1', done: true },
      },
    });
    const promoted = await client.callTool({
      name: 'ui_mutate',
      arguments: {
        conversationId: 'conv-e2e',
        action: { type: 'promote_fork', goalId: 'g1', forkId: 'f1' },
      },
    });
    const promotedPayload = promoted.structuredContent as BoardPayload;
    expect(promotedPayload.board.goals).toHaveLength(2);
    expect(promotedPayload.board.goals[0]?.folded).toBe(true);
    expect(promotedPayload.board.goals[1]).toMatchObject({
      id: 'g2',
      title: 'Keyboard shortcuts',
      folded: false,
      parentGoalId: 'g1',
      originForkId: 'f1',
    });

    // 4. Next turn PreInvocation hook detects user's manual edits
    const hookOut = handleHookEvent(
      { hookEventName: 'PreInvocation', conversationId: 'conv-e2e', invocationNum: 0 },
      dir,
    );
    expect(hookOut.injectSteps).toHaveLength(1);
    const msg = hookOut.injectSteps?.[0]?.systemMessage.systemMessage ?? '';
    expect(msg).toContain('Checked TODO t1');
    expect(msg).toContain('Promoted FORK f1 into active GOAL g2');

    // 5. Agent reads updated board cleanly
    const readRes = await client.callTool({
      name: 'dialog_outline_read',
      arguments: { conversationId: 'conv-e2e' },
    });
    const textContent = (readRes.content as Array<{ type: string; text?: string }>)[0]?.text ?? '';
    expect(textContent).toContain('[g2] Keyboard shortcuts (active, open, from g1/f1)');

    // 6. Merge g2 back into g1 via ui_mutate
    const mergedRes = await client.callTool({
      name: 'ui_mutate',
      arguments: {
        conversationId: 'conv-e2e',
        action: {
          type: 'merge_goals',
          sourceGoalId: 'g2',
          targetGoalId: 'g1',
          mergedTitle: 'Side-pane plugin + Shortcuts',
        },
      },
    });
    expect(mergedRes.isError).toBeFalsy();
    const mergedPayload = mergedRes.structuredContent as BoardPayload;
    expect(mergedPayload.board.goals).toHaveLength(1);
    expect(mergedPayload.board.goals[0]?.title).toBe('Side-pane plugin + Shortcuts');

    // 7. Agent can also merge two goals via dialog_outline_sync
    await client.callTool({
      name: 'dialog_outline_sync',
      arguments: {
        conversationId: 'conv-e2e',
        operations: [
          { type: 'start_goal', title: 'Extra thread' },
          { type: 'add_items', confirms: ['Extra decision'] },
          { type: 'merge_goals', sourceGoalId: 'g3', targetGoalId: 'g1' },
        ],
      },
    });
    const afterAgentMerge = await client.callTool({
      name: 'dialog_outline_read',
      arguments: { conversationId: 'conv-e2e' },
    });
    const finalText =
      (afterAgentMerge.content as Array<{ type: string; text?: string }>)[0]?.text ?? '';
    expect(finalText).toContain('Extra decision');
    expect(finalText).not.toContain('[g3]');

    // 8. Rank-aware add_items (insertAt: 0) + UI reorder_item + hook notification
    const rankedRes = await client.callTool({
      name: 'dialog_outline_sync',
      arguments: {
        conversationId: 'conv-e2e',
        operations: [
          { type: 'add_items', goalId: 'g1', insertAt: 0, todos: ['Discuss first'] },
          { type: 'add_items', goalId: 'g1', todos: ['Discuss later'] },
        ],
      },
    });
    expect(rankedRes.isError).toBeFalsy();
    const rankedPayload = rankedRes.structuredContent as BoardPayload;
    const todoTexts = rankedPayload.board.goals[0]?.todos.map((t) => t.text) ?? [];
    expect(todoTexts[0]).toBe('Discuss first');
    expect(todoTexts[todoTexts.length - 1]).toBe('Discuss later');

    const laterTodoId = rankedPayload.board.goals[0]!.todos.at(-1)!.id;
    const reorderedRes = await client.callTool({
      name: 'ui_mutate',
      arguments: {
        conversationId: 'conv-e2e',
        action: { type: 'reorder_item', goalId: 'g1', kind: 'todo', itemId: laterTodoId, toIndex: 0 },
      },
    });
    expect(reorderedRes.isError).toBeFalsy();
    const reorderedPayload = reorderedRes.structuredContent as BoardPayload;
    expect(reorderedPayload.board.goals[0]?.todos[0]?.id).toBe(laterTodoId);

    const rerankHook = handleHookEvent(
      { hookEventName: 'PreInvocation', conversationId: 'conv-e2e', invocationNum: 0 },
      dir,
    );
    expect(rerankHook.injectSteps?.[0]?.systemMessage.systemMessage).toContain(
      `Moved TODO ${laterTodoId}`,
    );

    // 9. Turn selected CONFIRM bullets into a folded plan (auto-saving plan file when no planPath provided)
    const addMoreConfirms = await client.callTool({
      name: 'dialog_outline_sync',
      arguments: {
        conversationId: 'conv-e2e',
        operations: [
          {
            type: 'add_items',
            goalId: 'g1',
            confirms: ['Plan bullet A', 'Plan bullet B', 'Keep bullet C'],
          },
        ],
      },
    });
    const confirmsBefore = (addMoreConfirms.structuredContent as BoardPayload).board.goals[0]!.confirms;
    const bulletA = confirmsBefore.find((c) => c.text === 'Plan bullet A')!;
    const bulletB = confirmsBefore.find((c) => c.text === 'Plan bullet B')!;

    const planRes = await client.callTool({
      name: 'ui_mutate',
      arguments: {
        conversationId: 'conv-e2e',
        action: {
          type: 'create_plan_from_confirms',
          goalId: 'g1',
          sourceConfirmIds: [bulletA.id, bulletB.id],
          title: 'Combined Plan A+B',
        },
      },
    });
    expect(planRes.isError).toBeFalsy();
    const planPayload = planRes.structuredContent as BoardPayload;
    const confirmsAfter = planPayload.board.goals[0]!.confirms;
    expect(confirmsAfter.some((c) => c.id === bulletA.id)).toBe(false);
    expect(confirmsAfter.some((c) => c.id === bulletB.id)).toBe(false);
    expect(confirmsAfter.some((c) => c.text === 'Keep bullet C')).toBe(true);
    const planItem = confirmsAfter.find((c) => c.kind === 'plan')!;
    expect(planItem).toBeDefined();
    expect(planItem.folded).toBe(true);
    expect(planItem.planUri).toMatch(/^file:\/\//);
    expect(planItem.planContent).toBeUndefined();
    expect(planItem.planPreview).toContain('Plan bullet A');
    expect(planItem.planPreview).toContain('Plan bullet B');
    // Verify the saved markdown plan file actually exists on disk
    const savedPlanPath = new URL(planItem.planUri!).pathname;
    expect(fs.existsSync(savedPlanPath)).toBe(true);

    // 10. Agent create_plan_from_confirms with an existing workspace planPath
    const externalPlanPath = path.join(dir, 'workspace-plan.md');
    fs.writeFileSync(externalPlanPath, '# Workspace Plan\n\n- Keep bullet C\n', 'utf8');
    const keepBulletC = confirmsAfter.find((c) => c.text === 'Keep bullet C')!;
    const agentPlanRes = await client.callTool({
      name: 'dialog_outline_sync',
      arguments: {
        conversationId: 'conv-e2e',
        operations: [
          {
            type: 'create_plan_from_confirms',
            goalId: 'g1',
            sourceConfirmIds: [keepBulletC.id],
            title: 'Workspace Plan',
            planPath: externalPlanPath,
          },
        ],
      },
    });
    expect(agentPlanRes.isError).toBeFalsy();
    const afterAgentPlan = (agentPlanRes.structuredContent as BoardPayload).board.goals[0]!.confirms;
    expect(afterAgentPlan.some((c) => c.id === keepBulletC.id)).toBe(false);
    const wsPlan = afterAgentPlan.find((c) => c.text === 'Workspace Plan')!;
    expect(wsPlan.kind).toBe('plan');
    expect(wsPlan.folded).toBe(true);
    expect(wsPlan.planUri).toContain('workspace-plan.md');
    // Full planContent is externalized off the wire payload; preview + lazy ui_read_plan serve it
    expect(wsPlan.planContent).toBeUndefined();
    expect(wsPlan.planPreview).toContain('Keep bullet C');

    const readPlanRes = await client.callTool({
      name: 'ui_read_plan',
      arguments: { conversationId: 'conv-e2e', goalId: 'g1', itemId: wsPlan.id },
    });
    expect(readPlanRes.isError).toBeFalsy();
    const readPlanData = readPlanRes.structuredContent as { content: string; planUri?: string };
    expect(readPlanData.content).toContain('# Workspace Plan');
    expect(readPlanData.content).toContain('Keep bullet C');

    // 11. Detail folding + folder grouping via agent & UI round-trip
    const detailAndGroupRes = await client.callTool({
      name: 'dialog_outline_sync',
      arguments: {
        conversationId: 'conv-e2e',
        operations: [
          {
            type: 'add_items',
            goalId: 'g1',
            todos: [
              { text: 'Tune IQL baseline', detail: 'tau=0.9, beta=10' },
              { text: 'Tune CQL baseline', detail: 'w in {0.3, 0.5}' },
            ],
          },
        ],
      },
    });
    expect(detailAndGroupRes.isError).toBeFalsy();
    const detailBoard = (detailAndGroupRes.structuredContent as BoardPayload).board;
    const iqlTodo = detailBoard.goals[0]!.todos.find((t) => t.text === 'Tune IQL baseline')!;
    const cqlTodo = detailBoard.goals[0]!.todos.find((t) => t.text === 'Tune CQL baseline')!;
    expect(iqlTodo.detail).toBe('tau=0.9, beta=10');
    expect(iqlTodo.detailFolded).toBe(true);

    const groupedRes = await client.callTool({
      name: 'ui_mutate',
      arguments: {
        conversationId: 'conv-e2e',
        action: {
          type: 'group_items',
          goalId: 'g1',
          kind: 'todo',
          itemIds: [iqlTodo.id, cqlTodo.id],
          title: 'Baseline sweeps',
        },
      },
    });
    expect(groupedRes.isError).toBeFalsy();
    const groupedBoard = (groupedRes.structuredContent as BoardPayload).board;
    expect(groupedBoard.goals[0]!.groups).toHaveLength(1);
    expect(groupedBoard.goals[0]!.todos.find((t) => t.id === iqlTodo.id)?.text).toBe(
      'Tune IQL baseline',
    );

    const groupHook = handleHookEvent(
      { hookEventName: 'PreInvocation', conversationId: 'conv-e2e', invocationNum: 0 },
      dir,
    );
    expect(groupHook.injectSteps?.[0]?.systemMessage.systemMessage).toContain('Baseline sweeps');

    await client.close();
  });
});
