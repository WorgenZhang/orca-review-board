import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import type { LiveSession } from './protocol'
import type { FocusNativeChatOptions, OrcaCliAdapter } from './orcaCli'
import * as workerModule from './worker'

afterEach(() => {
  workerModule.__setCliAdapterForTests(null)
})

function makeMockCli(sessionsRef: { list: LiveSession[] }): OrcaCliAdapter & {
  sentReplies: { id: string; text: string }[]
  focused: string[]
  focusedBots: { botName: string; sessionId: string }[]
  focusedTabs: string[]
  focusedTabOptions: (FocusNativeChatOptions | undefined)[]
} {
  const sentReplies: { id: string; text: string }[] = []
  const focused: string[] = []
  const focusedBots: { botName: string; sessionId: string }[] = []
  const focusedTabs: string[] = []
  const focusedTabOptions: (FocusNativeChatOptions | undefined)[] = []
  return {
    sentReplies,
    focused,
    focusedBots,
    focusedTabs,
    focusedTabOptions,
    async listSessions() {
      return [...sessionsRef.list]
    },
    async focusSession(s) {
      focused.push(s.id)
      return { ok: true, message: `已打开 ${s.workspace}` }
    },
    async focusBotChat(botName, sessionId) {
      focusedBots.push({ botName, sessionId })
      return { ok: true }
    },
    async focusNativeChatTab(title, options) {
      focusedTabs.push(title)
      focusedTabOptions.push(options)
      return { ok: true, via: 'tab' }
    },
    async sendReply(s, text) {
      sentReplies.push({ id: s.id, text })
      return { ok: true, message: '已发送回复' }
    },
    async readLatestReply(id) {
      const hit = sessionsRef.list.find((s) => s.id === id)
      return { ok: true, text: hit?.lastAssistantMessage || '' }
    }
  }
}

test('worker transitions working -> review, supports complete/reopen/reply, and opens folder workspace natively', async () => {
  const sessionsRef: { list: LiveSession[] } = {
    list: [
      {
        id: 's1',
        kind: 'chat',
        agent: 'antigravity',
        rawState: 'working',
        worktreeId: 'wt-frontend',
        workspace: '前端改版',
        repo: 'web-client',
        paneKey: 'p1',
        title: '首页导航改版',
        lastAssistantMessage: '',
        updatedAt: 1000
      }
    ]
  }
  const cli = makeMockCli(sessionsRef)
  workerModule.__setCliAdapterForTests(cli)

  const host = mockHost({
    results: {
      'workspace.readContext': { workspaceId: 'wt-frontend', branch: '', displayName: '前端改版', terminals: [] },
      'workspace.list': {
        workspaces: [
          { id: 'wt-frontend', kind: 'folder', name: '前端改版', project: 'web-client', path: '/tmp/web-client', branch: null, hostId: 'local' }
        ],
        truncated: false
      },
      'workspace.open': { opened: true }
    }
  })

  const worker = await mountWorker(workerModule, { host })

  const snap1 = await worker.request('board.get', { refresh: true })
  assert.equal(snap1.counts.working, 1)
  assert.equal(snap1.counts.review, 0)

  // Agent finishes reply -> automatically moves into persistent review.
  sessionsRef.list = [
    { ...sessionsRef.list[0], rawState: 'done', lastAssistantMessage: '首屏改版已就绪，请看。', updatedAt: 2000 }
  ]
  const snap2 = await worker.request('board.get', { refresh: true })
  assert.equal(snap2.counts.review, 1)
  assert.equal(snap2.cards[0].bucket, 'review')

  // Opening workspace + focusing exact native chat tab does NOT clear review state.
  const openRes = await worker.request('card.open', { id: 's1' })
  assert.equal(openRes.ok, true)
  assert.equal(openRes.message, undefined)
  assert.equal(worker.host.callsOf('workspace.open').length, 1)
  assert.deepEqual(cli.focusedTabs, ['首页导航改版'])
  assert.deepEqual(cli.focusedTabOptions, [{ initialDelayMs: 180 }])

  const snapAfterOpen = await worker.request('board.get', {})
  assert.equal(snapAfterOpen.cards[0].bucket, 'review')

  // Quick reply moves it back to working.
  const replyRes = await worker.request('card.reply', { id: 's1', text: '把按钮文案再缩短一点' })
  assert.equal(replyRes.ok, true)
  assert.equal(cli.sentReplies.length, 1)
  assert.equal(replyRes.snapshot?.counts.working, 1)

  // Next reply moves back to review, then explicit complete moves to done.
  sessionsRef.list = [
    { ...sessionsRef.list[0], rawState: 'done', lastAssistantMessage: '按钮文案已缩短。', updatedAt: 4000 }
  ]
  await worker.request('board.get', { refresh: true })
  const doneRes = await worker.request('card.complete', { id: 's1' })
  assert.equal(doneRes.ok, true)
  assert.equal(doneRes.snapshot?.counts.review, 0)
  assert.equal(doneRes.snapshot?.counts.done, 1)

  // Reopen brings it back to review.
  const reopenRes = await worker.request('card.reopen', { id: 's1' })
  assert.equal(reopenRes.ok, true)
  assert.equal(reopenRes.snapshot?.counts.review, 1)

  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('transient listSessions failure on first run does not bootstrap empty store and flood historical chats later', async () => {
  let shouldFail = true
  const sessionsRef: { list: LiveSession[] } = {
    list: [
      {
        id: 'old-1',
        kind: 'chat',
        agent: 'antigravity',
        rawState: 'done',
        worktreeId: 'wt-1',
        workspace: '后端接口服务',
        repo: 'acme-platform',
        paneKey: 'p-old',
        title: '历史旧对话',
        lastAssistantMessage: '很久以前的回复',
        updatedAt: 100
      }
    ]
  }
  const baseCli = makeMockCli(sessionsRef)
  workerModule.__setCliAdapterForTests({
    ...baseCli,
    async listSessions() {
      if (shouldFail) throw new Error('Orca busy')
      return baseCli.listSessions()
    }
  })

  const worker = await mountWorker(workerModule, { host: mockHost() })
  const failedSnap = await worker.request('board.get', { refresh: true })
  assert.ok(failedSnap.error?.includes('Orca busy'))

  // Next poll recovers -> first real snapshot still seeds historical done sessions into Done!
  shouldFail = false
  const recoveredSnap = await worker.request('board.get', { refresh: true })
  assert.equal(recoveredSnap.error, null)
  assert.equal(recoveredSnap.counts.review, 0)
  assert.equal(recoveredSnap.counts.done, 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('card.open routes bot sessions directly through native focusBotChat without fallback banner', async () => {
  const sessionsRef: { list: LiveSession[] } = {
    list: [
      {
        id: 'bot-101',
        kind: 'chat',
        agent: 'antigravity',
        rawState: 'done',
        worktreeId: 'folder:bot-home',
        workspace: '总控助手',
        repo: 'Bots',
        paneKey: 'p-bot',
        title: '总控助手',
        botName: '总控助手',
        activityTitle: '日常统筹主聊天',
        lastAssistantMessage: '我是常驻侧栏的总控入口。',
        updatedAt: 5000
      }
    ]
  }
  const cli = makeMockCli(sessionsRef)
  workerModule.__setCliAdapterForTests(cli)

  const worker = await mountWorker(workerModule, { host: mockHost() })
  await worker.request('board.get', { refresh: true })
  const res = await worker.request('card.open', { id: 'bot-101' })

  assert.equal(res.ok, true)
  assert.equal(res.message, undefined)
  assert.deepEqual(cli.focusedBots, [{ botName: '总控助手', sessionId: 'bot-101' }])
  assert.deepEqual(cli.focusedTabs, [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('worker preserves parentId on child cards and keeps waiting coordinator in working without double-counting', async () => {
  const sessionsRef: { list: LiveSession[] } = {
    list: [
      {
        id: 'bot-coordinator',
        kind: 'chat',
        agent: 'claude',
        rawState: 'done',
        worktreeId: 'folder:bot-home',
        workspace: '主协调代理',
        repo: 'Bots',
        paneKey: 'p-coord',
        title: '主协调代理',
        botName: '主协调代理',
        lastAssistantMessage: '已派发执行代理处理插件改造。',
        updatedAt: 5000
      },
      {
        id: 'worker-plugin',
        kind: 'chat',
        agent: 'claude',
        rawState: 'working',
        parentSessionId: 'bot-coordinator',
        hasLiveParent: true,
        worktreeId: 'folder:bot-home',
        workspace: '主协调代理',
        repo: 'Bots',
        paneKey: 'p-worker',
        title: '改造对话审查看板插件',
        lastAssistantMessage: '',
        updatedAt: 6000
      }
    ]
  }
  const cli = makeMockCli(sessionsRef)
  workerModule.__setCliAdapterForTests(cli)

  const worker = await mountWorker(workerModule, { host: mockHost() })
  const snap = await worker.request('board.get', { refresh: true })

  assert.equal(snap.counts.working, 2)
  assert.equal(snap.counts.review, 0)
  const parentCard = snap.cards.find((c) => c.id === 'bot-coordinator')
  const childCard = snap.cards.find((c) => c.id === 'worker-plugin')
  assert.equal(parentCard?.bucket, 'working')
  assert.equal(parentCard?.activeChildCount, 1)
  assert.equal(parentCard?.waitingForChildren, true)
  assert.equal(childCard?.bucket, 'working')
  assert.equal(childCard?.parentId, 'bot-coordinator')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('worker desktop notifications use Bot - Summary for bare Bot cards, fallback without dash, and keep card.open using bare title', async () => {
  const listCalls: unknown[] = []
  const sessionsRef: { list: LiveSession[] } = {
    list: [
      {
        id: 'bot-a',
        kind: 'chat',
        agent: 'claude',
        rawState: 'working',
        worktreeId: 'folder:bot-a',
        workspace: 'CoordBot',
        repo: 'Bots',
        paneKey: 'p-a',
        title: 'CoordBot',
        botName: 'CoordBot',
        taskSummary: '整理发布说明',
        taskSummaryFull: '整理季度发布说明完整版',
        lastAssistantMessage: '',
        updatedAt: 1000
      },
      {
        id: 'bot-b',
        kind: 'chat',
        agent: 'claude',
        rawState: 'working',
        worktreeId: 'folder:bot-b',
        workspace: 'OpsBot',
        repo: 'Bots',
        paneKey: 'p-b',
        title: 'OpsBot',
        botName: 'OpsBot',
        lastAssistantMessage: '',
        updatedAt: 1000
      }
    ]
  }

  const baseCli = makeMockCli(sessionsRef)
  const cli: OrcaCliAdapter & typeof baseCli = {
    ...baseCli,
    async listSessions(options?: unknown) {
      listCalls.push(options)
      return baseCli.listSessions()
    }
  }
  workerModule.__setCliAdapterForTests(cli)

  const host = mockHost({
    settings: { notifyOnReviewReady: true },
    results: {
      'notifications.show': {}
    }
  })

  const worker = await mountWorker(workerModule, { host })
  await worker.request('board.get', { refresh: true })
  assert.equal((listCalls[0] as { bypassItemCache?: boolean } | undefined)?.bypassItemCache, true)

  // Single Bot with summary finishes -> notification title uses `CoordBot - 整理发布说明`
  sessionsRef.list = [
    { ...sessionsRef.list[0], rawState: 'done', lastAssistantMessage: '发布说明已整理完毕。', updatedAt: 2000 },
    sessionsRef.list[1]
  ]
  const snapSingle = await worker.request('board.get', { refresh: true })
  const notifCalls1 = worker.host.callsOf('notifications.show')
  assert.equal(notifCalls1.length, 1)
  assert.equal((notifCalls1[0] as { title?: string }).title, '待你审查：CoordBot - 整理发布说明')

  // Card keeps bare title for safe native focus/open
  const botACard = snapSingle.cards.find((c) => c.id === 'bot-a')!
  assert.equal(botACard.title, 'CoordBot')
  assert.equal(botACard.taskSummary, '整理发布说明')
  await worker.request('card.open', { id: 'bot-a' })
  assert.deepEqual(cli.focusedBots, [{ botName: 'CoordBot', sessionId: 'bot-a' }])

  // Two cards finish together (one with summary, one bare fallback) -> multi notification body formats each cleanly
  await worker.request('card.complete', { id: 'bot-a' })
  sessionsRef.list = [
    {
      ...sessionsRef.list[0],
      rawState: 'done',
      lastAssistantMessage: '第三轮更新完成。',
      updatedAt: 5000
    },
    {
      ...sessionsRef.list[1],
      rawState: 'done',
      lastAssistantMessage: '巡检无异常。',
      updatedAt: 5000
    }
  ]
  await worker.request('board.get', { refresh: true })
  const notifCalls2 = worker.host.callsOf('notifications.show')
  assert.equal(notifCalls2.length, 2)
  assert.equal((notifCalls2[1] as { body?: string }).body, 'CoordBot - 整理发布说明、OpsBot')

  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
