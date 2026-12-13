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

  // Collapsed by default: parent is visible with top-level anchor emoji + chevron toggle + child count indicator, children are NOT rendered flat at top level.
  assert.ok(panel.find({ text: '💠 主协调代理' }))
  const rootToggle = () => panel.findAll({ role: 'button' }).find((b) => String(b.props?.tooltip || '').includes('主协调代理'))
  const subToggle = () => panel.findAll({ role: 'button' }).find((b) => String(b.props?.tooltip || '').includes('子调度器任务'))
  assert.ok(rootToggle())
  assert.equal(rootToggle()?.text, '▸')
  assert.ok(panel.find({ role: 'button', text: /▸ 2 个子任务/ }))
  assert.equal(panel.find({ text: /子调度器任务/ }), null)
  assert.equal(panel.find({ text: /底层实现与测试/ }), null)

  // Click parent chevron to expand -> reveals level-1 child (still collapsed for level-2 grandchild).
  await panel.press(rootToggle()!)
  assert.equal(rootToggle()?.text, '▾')
  assert.ok(panel.find({ text: '子调度器任务' }))
  assert.equal(subToggle()?.text, '▸')
  assert.equal(panel.find({ text: /底层实现与测试/ }), null)

  // Click level-1 child chevron to expand -> reveals level-2 grandchild with branch prefix.
  await panel.press(subToggle()!)
  assert.equal(subToggle()?.text, '▾')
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
  assert.equal(rootToggle()?.text, '▾')
  assert.equal(subToggle()?.text, '▾')
  assert.ok(panel.find({ text: /└ 底层实现与测试/ }))

  // Clicking parent chevron again collapses the subtree, and another poll keeps it collapsed.
  await panel.press(rootToggle()!)
  assert.equal(panel.find({ text: /子调度器任务/ }), null)
  assert.equal(panel.find({ text: /底层实现与测试/ }), null)

  await panel.post('board.changed', { ...snap, refreshedAt: snap.refreshedAt + 30_000 })
  assert.equal(rootToggle()?.text, '▸')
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
  const rootToggle = () => panel.findAll({ role: 'button' }).find((b) => String(b.props?.tooltip || '').includes('主协调代理'))
  const subToggle = () => panel.findAll({ role: 'button' }).find((b) => String(b.props?.tooltip || '').includes('子调度器任务'))

  // Filtering to child's workspace auto-expands ancestor chain so the matching child is immediately visible in hierarchy.
  await panel.select({ label: '筛选工作区' }, '前端改版')
  assert.equal(rootToggle()?.text, '▾')
  assert.equal(subToggle()?.text, '▾')
  assert.ok(panel.find({ text: /└ 底层实现与测试/ }))

  // Filtering to parent's workspace keeps parent and allows expanding its cross-workspace children.
  await panel.select({ label: '筛选工作区' }, '主协调代理')
  assert.equal(rootToggle()?.text, '▸')
  await panel.press(rootToggle()!)
  assert.ok(panel.find({ text: '子调度器任务' }))
  assert.equal(subToggle()?.text, '▸')

  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('renders BotName - Summary on bare Bot cards across Working parent/leaf, Review, and Completed while preserving collapse and hiding dash when absent', async () => {
  const snap: BoardSnapshot = {
    cards: [
      {
        id: 'review-bot-with-summary',
        kind: 'chat',
        agent: 'claude',
        rawState: 'done',
        bucket: 'review',
        needsDecision: false,
        activeChildCount: 0,
        waitingForChildren: false,
        botName: 'DocBot',
        taskSummary: '整理发布说明',
        taskSummaryFull: '整理季度发布说明与升级指引完整版',
        worktreeId: 'folder:doc',
        workspace: 'DocBot',
        repo: 'Bots',
        paneKey: 'p-doc',
        title: 'DocBot',
        replyPreview: '已整理完成，请核对。',
        updatedAt: 1796400500000,
        reviewSinceAt: 1796400500000,
        completedAt: null
      },
      {
        id: 'review-bot-no-summary',
        kind: 'chat',
        agent: 'claude',
        rawState: 'done',
        bucket: 'review',
        needsDecision: false,
        activeChildCount: 0,
        waitingForChildren: false,
        botName: 'IdleBot',
        worktreeId: 'folder:idle',
        workspace: 'IdleBot',
        repo: 'Bots',
        paneKey: 'p-idle',
        title: 'IdleBot',
        replyPreview: '收到。',
        updatedAt: 1796400400000,
        reviewSinceAt: 1796400400000,
        completedAt: null
      },
      {
        id: 'working-parent-bot',
        kind: 'chat',
        agent: 'claude',
        rawState: 'done',
        bucket: 'working',
        needsDecision: false,
        activeChildCount: 1,
        waitingForChildren: true,
        botName: 'CoordBot',
        taskSummary: '汇总季度指标与成本对比',
        taskSummaryFull: '汇总季度核心指标与多地区成本对比报告',
        worktreeId: 'folder:coord',
        workspace: 'CoordBot',
        repo: 'Bots',
        paneKey: 'p-coord',
        title: 'CoordBot',
        replyPreview: '已派发执行子任务。',
        updatedAt: 1796400600000,
        reviewSinceAt: null,
        completedAt: null
      },
      {
        id: 'working-child-1',
        kind: 'chat',
        agent: 'claude',
        rawState: 'working',
        bucket: 'working',
        needsDecision: false,
        activeChildCount: 0,
        waitingForChildren: false,
        parentId: 'working-parent-bot',
        worktreeId: 'wt-api',
        workspace: '后端接口服务',
        repo: 'acme-platform',
        paneKey: 'p-child',
        title: '拉取指标明细脚本',
        replyPreview: '',
        updatedAt: 1796400650000,
        reviewSinceAt: null,
        completedAt: null
      },
      {
        id: 'working-leaf-bot',
        kind: 'chat',
        agent: 'claude',
        rawState: 'working',
        bucket: 'working',
        needsDecision: false,
        activeChildCount: 0,
        waitingForChildren: false,
        botName: 'VideoBot',
        taskSummary: '生成分镜脚本',
        taskSummaryFull: '生成产品演示分镜脚本与节奏表',
        worktreeId: 'folder:video',
        workspace: 'VideoBot',
        repo: 'Bots',
        paneKey: 'p-video',
        title: 'VideoBot',
        replyPreview: '',
        updatedAt: 1796400550000,
        reviewSinceAt: null,
        completedAt: null
      },
      {
        id: 'done-bot',
        kind: 'chat',
        agent: 'claude',
        rawState: 'done',
        bucket: 'done',
        needsDecision: false,
        activeChildCount: 0,
        waitingForChildren: false,
        botName: 'OpsBot',
        taskSummary: '巡检镜像构建缓存',
        taskSummaryFull: '巡检镜像构建缓存与磁盘配额',
        worktreeId: 'folder:ops',
        workspace: 'OpsBot',
        repo: 'Bots',
        paneKey: 'p-ops',
        title: 'OpsBot',
        replyPreview: '已完成。',
        updatedAt: 1796400100000,
        reviewSinceAt: null,
        completedAt: 1796400200000
      }
    ],
    workspaces: [
      { name: 'DocBot', repo: 'Bots', reviewCount: 1, workingCount: 0 },
      { name: 'IdleBot', repo: 'Bots', reviewCount: 1, workingCount: 0 },
      { name: 'CoordBot', repo: 'Bots', reviewCount: 0, workingCount: 1 },
      { name: 'VideoBot', repo: 'Bots', reviewCount: 0, workingCount: 1 }
    ],
    focusedWorkspace: 'CoordBot',
    settings: {
      workspaceScope: 'all',
      showCompleted: true,
      showLastReply: true,
      notifyOnReviewReady: false,
      hiddenWorkspaces: []
    },
    counts: { review: 2, working: 3, done: 1 },
    refreshedAt: 1796400650000,
    error: null
  }

  const host = mockHost({
    requests: {
      'board.get': () => snap
    }
  })

  panel = await mount(panelModule, { host })

  // Review section: Bot with summary shows `DocBot - 整理发布说明`; Bot without summary shows bare `IdleBot` (no dash!)
  assert.ok(panel.find({ text: 'DocBot - 整理发布说明' }))
  assert.ok(panel.find({ text: 'IdleBot' }))
  assert.equal(panel.find({ text: /IdleBot -/ }), null)

  // Working parent renders top-level anchor emoji + compact summary + chevron toggle button with full tooltip
  assert.ok(panel.find({ text: /💠 CoordBot - 汇总季度指标/ }))
  const parentBtn = panel
    .findAll({ role: 'button' })
    .find((b) => String(b.props?.tooltip || '').includes('CoordBot - 汇总季度核心指标与多地区成本对比报告'))
  assert.ok(parentBtn)
  assert.equal(parentBtn?.text, '▸')

  // Clicking chevron toggle button still expands children
  await panel.press(parentBtn!)
  assert.ok(panel.find({ text: /└ 拉取指标明细脚本/ }))

  // Working leaf Bot (depth 0) shows top-level anchor emoji + `VideoBot - 生成分镜脚本`
  assert.ok(panel.find({ text: '💠 VideoBot - 生成分镜脚本' }))

  // Completed section (expand Collapsible first) shows `OpsBot - 巡检镜像构建缓存`
  await panel.toggle({ text: /已完成（1）/ })
  assert.ok(panel.find({ text: 'OpsBot - 巡检镜像构建缓存' }))

  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})

test('widens working parent title budget and strips child template prefixes in display without mutating card.title or losing tooltip', async () => {
  const openedIds: string[] = []
  const rawChildTitle = '任务规格：实现侧栏父子标题宽度预算与前缀清洗'
  const rawSubParentTitle = '# 子任务规格：鉴权与路由重构'
  const snap: BoardSnapshot = {
    cards: [
      {
        id: 'parent-wide',
        kind: 'chat',
        agent: 'claude',
        rawState: 'done',
        bucket: 'working',
        needsDecision: false,
        activeChildCount: 1,
        waitingForChildren: true,
        botName: '主控代理',
        taskSummary: '评估并改造审查看板父子标题宽度与前缀清洗规则',
        taskSummaryFull: '评估并改造审查看板父子标题宽度与前缀清洗规则',
        worktreeId: 'folder:boss',
        workspace: '主控代理',
        repo: 'Bots',
        paneKey: 'p-boss',
        title: '主控代理',
        replyPreview: '',
        updatedAt: 1796400700000,
        reviewSinceAt: null,
        completedAt: null
      },
      {
        id: 'sub-prefixed',
        kind: 'chat',
        agent: 'claude',
        rawState: 'done',
        bucket: 'working',
        needsDecision: false,
        activeChildCount: 1,
        waitingForChildren: true,
        parentId: 'parent-wide',
        worktreeId: 'wt-sub',
        workspace: '后端接口服务',
        repo: 'acme-platform',
        paneKey: 'p-sub',
        title: rawSubParentTitle,
        replyPreview: '',
        updatedAt: 1796400750000,
        reviewSinceAt: null,
        completedAt: null
      },
      {
        id: 'child-prefixed',
        kind: 'chat',
        agent: 'claude',
        rawState: 'working',
        bucket: 'working',
        needsDecision: false,
        activeChildCount: 0,
        waitingForChildren: false,
        parentId: 'sub-prefixed',
        worktreeId: 'wt-leaf',
        workspace: '前端改版',
        repo: 'web-client',
        paneKey: 'p-leaf',
        title: rawChildTitle,
        replyPreview: '',
        updatedAt: 1796400800000,
        reviewSinceAt: null,
        completedAt: null
      }
    ],
    workspaces: [
      { name: '主控代理', repo: 'Bots', reviewCount: 0, workingCount: 1 },
      { name: '后端接口服务', repo: 'acme-platform', reviewCount: 0, workingCount: 1 },
      { name: '前端改版', repo: 'web-client', reviewCount: 0, workingCount: 1 }
    ],
    focusedWorkspace: '主控代理',
    settings: {
      workspaceScope: 'all',
      showCompleted: false,
      showLastReply: true,
      notifyOnReviewReady: false,
      hiddenWorkspaces: []
    },
    counts: { review: 0, working: 3, done: 0 },
    refreshedAt: 1796400800000,
    error: null
  }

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

  // Working parent renders compact noun-phrase summary cleanly without ellipsis inside responsive `<Text truncate>`
  const parentTitleEl = panel.find({ type: 'Text', text: /💠 主控代理 - / })
  assert.ok(parentTitleEl, 'expected top-level working parent title with 💠 visual anchor')
  assert.equal(parentTitleEl?.props?.weight, 'semibold')
  assert.ok(!parentTitleEl?.text.includes('…') && !parentTitleEl?.text.includes('...'))
  const parentToggle = panel
    .findAll({ role: 'button' })
    .find((b) => String(b.props?.tooltip || '').includes('主控代理 - 评估并改造审查看板父子标题宽度与前缀清洗规则'))
  assert.ok(parentToggle)

  // Expand parent -> nested sub-coordinator strips `# 子任务规格：` in display, preserves full title in tooltip
  await panel.press(parentToggle!)
  const subTitleEl = panel.find({ type: 'Text', text: '鉴权与路由重构' })
  assert.ok(subTitleEl, 'expected sub-coordinator title to strip # 子任务规格： prefix without parent emoji')
  assert.equal(subTitleEl?.props?.weight, 'regular')
  assert.equal(panel.find({ text: /子任务规格/ }), null)
  const subToggle = panel
    .findAll({ role: 'button' })
    .find((b) => String(b.props?.tooltip || '').includes(rawSubParentTitle))
  assert.ok(subToggle)

  // Expand sub-coordinator -> leaf child strips `任务规格：` in display, keeps raw card.title & tooltip intact
  await panel.press(subToggle!)
  const leafTitleEl = panel.find({ type: 'Text', text: '└ 实现侧栏父子标题宽度预算与前缀清洗' })
  assert.ok(leafTitleEl)
  assert.equal(leafTitleEl?.props?.weight, 'regular')
  assert.equal(panel.find({ text: /任务规格：/ }), null)
  assert.equal(snap.cards[2].title, rawChildTitle)

  // Verify strong visual hierarchy between depth-0 parent (`accent` border & badge) and depth>0 children (hairline border & `neutral` badge)
  const treeText = (node: unknown): string => {
    if (typeof node === 'string') return node
    if (!node || typeof node !== 'object') return ''
    const children = (node as { children?: unknown[] }).children
    return Array.isArray(children) ? children.map(treeText).join(' ') : ''
  }
  const collectBoxes = (node: unknown, out: { props?: Record<string, unknown>; text: string }[] = []) => {
    if (!node || typeof node !== 'object') return out
    const el = node as { type?: string; props?: Record<string, unknown>; children?: unknown[] }
    if (el.type === 'Box') out.push({ props: el.props, text: treeText(el) })
    if (Array.isArray(el.children)) {
      for (const ch of el.children) collectBoxes(ch, out)
    }
    return out
  }
  const workingBoxes = collectBoxes(panel.tree())
  const parentCardBox = workingBoxes.find(
    (b) => b.props?.border === 'accent' && b.props?.background === 'accent' && b.text.includes('💠 主控代理')
  )
  assert.ok(parentCardBox, 'expected top-level working parent Box to use border="accent" and background="accent"')
  const childCardBox = workingBoxes.find(
    (b) => b.props?.border === true && b.props?.background === 'card' && b.text.includes('└ 实现侧栏父子标题宽度预算与前缀清洗')
  )
  assert.ok(childCardBox, 'expected subordinate child Box to use hairline border={true} and background="card"')

  const badges = panel.findAll({ type: 'Badge' })
  const parentBadge = badges.find((b) => b.text === '等 2 子任务')
  assert.ok(parentBadge, 'expected top-level parent status badge')
  assert.equal(parentBadge?.props?.tone, 'accent')
  const subBadge = badges.find((b) => b.text === '等 1 子任务')
  assert.ok(subBadge, 'expected depth-1 sub-coordinator status badge')
  assert.equal(subBadge?.props?.tone, 'neutral')
  const leafBadge = badges.find((b) => b.text === '进行中')
  assert.ok(leafBadge, 'expected depth-2 leaf child status badge')
  assert.equal(leafBadge?.props?.tone, 'neutral')

  const openButtons = panel.findAll({ role: 'button', text: '去查看' })
  assert.equal(openButtons.length, 3)
  assert.equal(openButtons[2].props?.tooltip, rawChildTitle)
  await panel.press(openButtons[2])
  assert.deepEqual(openedIds, ['child-prefixed'])

  assert.deepEqual(panel.errors, [])
  assert.deepEqual(panel.warnings, [])
  assert.deepEqual(panel.refusals, [])
})
