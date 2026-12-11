import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import type { BoardSnapshot } from './protocol'
import * as panelModule from './panel'

let panel: TestPanel | undefined
afterEach(() => panel?.unmount())

function sampleSnapshot(showCompleted = false): BoardSnapshot {
  return {
    cards: [
      {
        id: 'c-review',
        kind: 'chat',
        agent: 'antigravity',
        rawState: 'done',
        bucket: 'review',
        needsDecision: false,
        activeChildCount: 0,
        waitingForChildren: false,
        worktreeId: 'wt-1',
        workspace: '前端改版',
        repo: 'web-client',
        paneKey: 'p-1',
        title: '首页导航改版',
        replyPreview: '首屏方案已经改好，等你确认。',
        updatedAt: 1796400000000,
        reviewSinceAt: 1796400000000,
        completedAt: null
      },
      {
        id: 'c-working',
        kind: 'chat',
        agent: 'codex',
        rawState: 'working',
        bucket: 'working',
        needsDecision: false,
        activeChildCount: 0,
        waitingForChildren: false,
        worktreeId: 'wt-2',
        workspace: '后端接口服务',
        repo: 'acme-platform',
        paneKey: 'p-2',
        title: '自动化部署流水线重构',
        replyPreview: '',
        updatedAt: 1796400100000,
        reviewSinceAt: null,
        completedAt: null
      },
      {
        id: 'c-done',
        kind: 'chat',
        agent: 'claude',
        rawState: 'done',
        bucket: 'done',
        needsDecision: false,
        activeChildCount: 0,
        waitingForChildren: false,
        worktreeId: 'wt-3',
        workspace: '运维脚本',
        repo: 'infra-ops',
        paneKey: 'p-3',
        title: '日志采集与告警复测',
        replyPreview: '已完成。',
        updatedAt: 1796390000000,
        reviewSinceAt: null,
        completedAt: 1796395000000
      }
    ],
    workspaces: [
      { name: '前端改版', repo: 'web-client', reviewCount: 1, workingCount: 0 },
      { name: '后端接口服务', repo: 'acme-platform', reviewCount: 0, workingCount: 1 }
    ],
    focusedWorkspace: '前端改版',
    settings: {
      workspaceScope: 'all',
      showCompleted,
      showLastReply: true,
      notifyOnReviewReady: false,
      hiddenWorkspaces: []
    },
    counts: { review: 1, working: 1, done: 1 },
    refreshedAt: 1796400100000,
    error: null
  }
}

test('hides Completed module by default and completes a review card on button press', async () => {
  let completedCalled: string | null = null
  const snap = sampleSnapshot(false)
  const host = mockHost({
    requests: {
      'board.get': () => snap,
      'card.complete': (input: unknown) => {
        const { id } = input as { id: string }
        completedCalled = id
        const next: BoardSnapshot = {
          ...snap,
          cards: snap.cards.map((c) => (c.id === id ? { ...c, bucket: 'done', completedAt: 1796400200000 } : c)),
          counts: { review: 0, working: 1, done: 2 }
        }
        return { ok: true, message: '已确认完成', snapshot: next }
      }
    }
  })

  panel = await mount(panelModule, { host })

  // Shows Review and Working, hides Completed completely.
  assert.ok(panel.find({ text: /首页导航改版/ }))
  assert.ok(panel.find({ text: /自动化部署流水线重构/ }))
  assert.equal(panel.find({ text: /日志采集与告警复测/ }), null)
  assert.equal(panel.find({ text: /已完成（/ }), null)

  // Press 确认完成 -> disappears from Review without leaving a stale banner.
  await panel.press({ role: 'button', text: /确认完成/ })
  assert.equal(completedCalled, 'c-review')
  assert.equal(panel.find({ text: /首页导航改版/ }), null)
  assert.equal(panel.find({ text: /已确认完成/ }), null)
  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('filters cards by workspace selection and shows Completed only when enabled', async () => {
  const snap = sampleSnapshot(true)
  const host = mockHost({
    requests: {
      'board.get': () => snap
    }
  })

  panel = await mount(panelModule, { host })
  assert.ok(panel.find({ text: /已完成（1）/ }))

  await panel.select({ label: '筛选工作区' }, '前端改版')
  assert.ok(panel.find({ text: /首页导航改版/ }))
  assert.equal(panel.find({ text: /自动化部署流水线重构/ }), null)

  // Selecting a workspace with 0 review cards shows quick jump back to all workspaces.
  await panel.select({ label: '筛选工作区' }, '后端接口服务')
  assert.ok(panel.find({ role: 'button', text: /查看全部工作区（1）/ }))
  await panel.press({ role: 'button', text: /查看全部工作区（1）/ })
  assert.ok(panel.find({ text: /首页导航改版/ }))

  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
})

function hierarchySnapshot(): BoardSnapshot {
  return {
    cards: [
      {
        id: 'bot-boss',
        kind: 'chat',
        agent: 'claude',
        rawState: 'done',
        bucket: 'working',
        needsDecision: false,
        activeChildCount: 2,
        waitingForChildren: true,
        worktreeId: 'folder:boss',
        workspace: '主协调代理',
        repo: 'Bots',
        paneKey: 'p-boss',
        title: '主协调代理',
        replyPreview: '已派发执行子任务。',
        updatedAt: 1796400100000,
        reviewSinceAt: null,
        completedAt: null
      },
      {
        id: 'sub-coord',
        kind: 'chat',
        agent: 'claude',
        rawState: 'done',
        bucket: 'working',
        needsDecision: false,
        activeChildCount: 1,
        waitingForChildren: true,
        parentId: 'bot-boss',
        worktreeId: 'wt-alpha',
        workspace: '后端接口服务',
        repo: 'acme-platform',
        paneKey: 'p-sub',
        title: '子调度器任务',
        replyPreview: '',
        updatedAt: 1796400200000,
        reviewSinceAt: null,
        completedAt: null
      },
      {
        id: 'leaf-worker',
        kind: 'chat',
        agent: 'claude',
        rawState: 'working',
        bucket: 'working',
        needsDecision: false,
        activeChildCount: 0,
        waitingForChildren: false,
        parentId: 'sub-coord',
        worktreeId: 'wt-beta',
        workspace: '前端改版',
        repo: 'web-client',
        paneKey: 'p-leaf',
        title: '底层实现与测试',
        replyPreview: '',
        updatedAt: 1796400300000,
        reviewSinceAt: null,
        completedAt: null
      }
    ],
    workspaces: [
      { name: '主协调代理', repo: 'Bots', reviewCount: 0, workingCount: 1 },
      { name: '后端接口服务', repo: 'acme-platform', reviewCount: 0, workingCount: 1 },
      { name: '前端改版', repo: 'web-client', reviewCount: 0, workingCount: 1 }
    ],
    focusedWorkspace: '主协调代理',
    settings: {
      workspaceScope: 'all',
      showCompleted: false,
      showLastReply: true,
      notifyOnReviewReady: false,
      hiddenWorkspaces: []
    },
    counts: { review: 0, working: 3, done: 0 },
    refreshedAt: 1796400300000,
    error: null
  }
}

test('working tasks render as collapsible parent-child hierarchy, preserve expand state across polls, and child open does not collapse parent', async () => {
  const openedIds: string[] = []
  const snap = hierarchySnapshot()
  const host = mockHost({
    requests: {
      'board.get': () => snap,
      'card.open': (input: unknown) => {
        openedIds.push((input as { id: string }).id)
        return { ok: true }
      }
    }
  })

  panel = await mount(panelModule, { host })

  // Collapsed by default: parent is visible with child count indicator, children are NOT rendered flat at top level.
  assert.ok(panel.find({ role: 'button', text: /▸ 主协调代理/ }))
  assert.ok(panel.find({ role: 'button', text: /▸ 2 个子任务/ }))
  assert.equal(panel.find({ text: /子调度器任务/ }), null)
  assert.equal(panel.find({ text: /底层实现与测试/ }), null)

  // Click parent to expand -> reveals level-1 child (still collapsed for level-2 grandchild).
  await panel.press({ role: 'button', text: /▸ 主协调代理/ })
  assert.ok(panel.find({ role: 'button', text: /▾ 主协调代理/ }))
  assert.ok(panel.find({ role: 'button', text: /▸ 子调度器任务/ }))
  assert.equal(panel.find({ text: /底层实现与测试/ }), null)

  // Click level-1 child to expand -> reveals level-2 grandchild with branch prefix.
  await panel.press({ role: 'button', text: /▸ 子调度器任务/ })
  assert.ok(panel.find({ role: 'button', text: /▾ 子调度器任务/ }))
  assert.ok(panel.find({ text: /└ 底层实现与测试/ }))

  // Clicking a child's 「去查看」 opens that child and keeps parent expanded.
  const openButtons = panel.findAll({ role: 'button', text: '去查看' })
  assert.equal(openButtons.length, 3)
  await panel.press(openButtons[2])
  assert.deepEqual(openedIds, ['leaf-worker'])
  assert.ok(panel.find({ text: /└ 底层实现与测试/ }))

  // 15-second poll refresh preserves expanded state!
  await panel.post('board.changed', {
    ...snap,
    refreshedAt: snap.refreshedAt + 15_000,
    cards: snap.cards.map((c) => (c.id === 'leaf-worker' ? { ...c, updatedAt: c.updatedAt + 15_000 } : c))
  })
  assert.ok(panel.find({ role: 'button', text: /▾ 主协调代理/ }))
  assert.ok(panel.find({ role: 'button', text: /▾ 子调度器任务/ }))
  assert.ok(panel.find({ text: /└ 底层实现与测试/ }))

  // Clicking parent again collapses the subtree, and another poll keeps it collapsed.
  await panel.press({ role: 'button', text: /▾ 主协调代理/ })
  assert.equal(panel.find({ text: /子调度器任务/ }), null)
  assert.equal(panel.find({ text: /底层实现与测试/ }), null)

  await panel.post('board.changed', { ...snap, refreshedAt: snap.refreshedAt + 30_000 })
  assert.ok(panel.find({ role: 'button', text: /▸ 主协调代理/ }))
  assert.equal(panel.find({ text: /子调度器任务/ }), null)

  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('workspace filter keeps parent-child hierarchy when selecting either parent or child workspace', async () => {
  const snap = hierarchySnapshot()
  const host = mockHost({
    requests: {
      'board.get': () => snap
    }
  })

  panel = await mount(panelModule, { host })

  // Filtering to child's workspace auto-expands ancestor chain so the matching child is immediately visible in hierarchy.
  await panel.select({ label: '筛选工作区' }, '前端改版')
  assert.ok(panel.find({ role: 'button', text: /▾ 主协调代理/ }))
  assert.ok(panel.find({ role: 'button', text: /▾ 子调度器任务/ }))
  assert.ok(panel.find({ text: /└ 底层实现与测试/ }))

  // Filtering to parent's workspace keeps parent and allows expanding its cross-workspace children.
  await panel.select({ label: '筛选工作区' }, '主协调代理')
  assert.ok(panel.find({ role: 'button', text: /▸ 主协调代理/ }))
  await panel.press({ role: 'button', text: /▸ 主协调代理/ })
  assert.ok(panel.find({ role: 'button', text: /▸ 子调度器任务/ }))

  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})
