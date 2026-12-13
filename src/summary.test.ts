import { assert, describe, test } from 'orca/testing'
import {
  BotItemCache,
  DEFAULT_SUMMARY_MAX_UNITS,
  cleanActivityTitle,
  cleanPromptOrSubject,
  cleanWorkerTaskTitle,
  compactToNounPhrase,
  displayWidth,
  extractAssistantOutcomeSummary,
  extractItemLinkSummary,
  formatDisplayTitle,
  isBareBotTitle,
  resolveBotTaskSummary,
  selectBotsToFetch,
  stripTemplateTitlePrefixes,
  truncateByDisplayWidth,
  type BotSummaryInput
} from './summary'

describe('bot card task summary (pure local 5-level extractor)', () => {
  test('displayWidth and truncateByDisplayWidth count CJK/fullwidth as 2 and ASCII as 1 without splitting surrogate pairs', () => {
    assert.equal(displayWidth('abc'), 3)
    assert.equal(displayWidth('中文'), 4)
    assert.equal(displayWidth('Fix 登录'), 8)
    assert.equal(displayWidth('🚀发布'), 6)

    // Within budget -> unchanged
    assert.equal(truncateByDisplayWidth('整理发布说明', 24), '整理发布说明')

    // Exceeds budget -> truncates cleanly at word/CJK boundary with ZERO ellipsis
    const cutCn = truncateByDisplayWidth('梳理全链路登录鉴权与会话刷新重构方案', 20)
    assert.ok(displayWidth(cutCn) <= 20, `expected width <= 20, got ${displayWidth(cutCn)} for "${cutCn}"`)
    assert.ok(!cutCn.includes('…') && !cutCn.includes('...'), `unexpected ellipsis in "${cutCn}"`)

    const cutMix = truncateByDisplayWidth('Fix OAuth callback redirect loop on mobile', 20)
    assert.ok(displayWidth(cutMix) <= 20, `expected width <= 20, got ${displayWidth(cutMix)} for "${cutMix}"`)
    assert.equal(cutMix, 'Fix OAuth callback')
    assert.ok(!cutMix.includes('…') && !cutMix.includes('...'))

    // Preserves `等N项` suffix when truncating multi-child summaries, without ellipsis
    const cutMulti = truncateByDisplayWidth('排查数据库连接池超时与重试抖动问题等3项', 22)
    assert.ok(displayWidth(cutMulti) <= 22, `expected width <= 22, got ${displayWidth(cutMulti)} for "${cutMulti}"`)
    assert.ok(cutMulti.endsWith('等3项'), `expected suffix 等3项, got "${cutMulti}"`)
    assert.ok(!cutMulti.includes('…') && !cutMulti.includes('...'), `unexpected ellipsis in "${cutMulti}"`)

    // Does not split emoji surrogate pairs and never appends ellipsis
    const cutEmoji = truncateByDisplayWidth('🚀🎉🔥上线检查清单', 5)
    assert.ok(displayWidth(cutEmoji) <= 5)
    assert.ok(!cutEmoji.includes('…') && !cutEmoji.includes('...'))
    assert.ok(!/[\uD800-\uDFFF]/.test(cutEmoji.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')))
  })

  test('isBareBotTitle only matches sessions whose title equals botName', () => {
    assert.equal(isBareBotTitle('CoordBot', 'CoordBot'), true)
    assert.equal(isBareBotTitle(' coordbot ', 'CoordBot'), true)
    assert.equal(isBareBotTitle('CoordBot - 已有摘要', 'CoordBot'), false)
    assert.equal(isBareBotTitle('Fix login redirect', 'CoordBot'), false)
    assert.equal(isBareBotTitle('Fix login redirect', undefined), false)
  })

  test('enforces strict 5-level priority order (P1 > P2 > P3 > P4 > P5) and degrades cleanly without dash', () => {
    const baseInput: BotSummaryInput = {
      botName: 'CoordBot',
      sessionId: 'sess-coord-1',
      botItems: [
        {
          number: 42,
          title: '整理季度发布说明',
          status: 'in_progress',
          chat: { id: 'sess-coord-1', kind: 'home', title: 'Home' },
          updatedAt: 5000
        }
      ],
      lastAssistantMessage: '进展已记录在 [修复登录回调重定向](item:18) 中。',
      activeChildren: [
        {
          id: 'child-1',
          title: '任务规格：补充鉴权单测',
          stateStartedAt: 1000,
          updatedAt: 2000
        }
      ],
      activityTitle: '汇总季度指标',
      prompt: '请帮我排查构建缓慢原因'
    }

    // P1 wins over P2..P5
    const r1 = resolveBotTaskSummary(baseInput)
    assert.equal(r1?.source, 'p1')
    assert.equal(r1?.summaryFull, '整理季度发布说明')

    // Without P1 -> P2 wins
    const r2 = resolveBotTaskSummary({ ...baseInput, botItems: [] })
    assert.equal(r2?.source, 'p2')
    assert.equal(r2?.summaryFull, '修复登录回调重定向')

    // Without P1, P2 -> P3 wins
    const r3 = resolveBotTaskSummary({ ...baseInput, botItems: [], lastAssistantMessage: '已完成。' })
    assert.equal(r3?.source, 'p3')
    assert.equal(r3?.summaryFull, '补充鉴权单测')

    // Without P1..P3 -> P4 (current-turn outcome or prompt) beats stale activityTitle
    const r4Outcome = resolveBotTaskSummary({
      ...baseInput,
      phase: 'review',
      botItems: [],
      lastAssistantMessage: '已完成 **auth-service** 令牌刷新链路重构。',
      activeChildren: []
    })
    assert.equal(r4Outcome?.source, 'p4')
    assert.equal(r4Outcome?.summaryFull, 'auth-service 令牌刷新链路重构')

    const r4Prompt = resolveBotTaskSummary({
      ...baseInput,
      phase: 'review',
      botItems: [],
      lastAssistantMessage: '已完成。',
      activeChildren: []
    })
    assert.equal(r4Prompt?.source, 'p4')
    assert.equal(r4Prompt?.summaryFull, '排查构建缓慢原因')

    // Without P1..P4 (generic reply + continuation prompt) -> P5 falls back to non-Home activityTitle
    const r5 = resolveBotTaskSummary({
      ...baseInput,
      phase: 'review',
      botItems: [],
      lastAssistantMessage: '已完成。',
      activeChildren: [],
      prompt: '继续'
    })
    assert.equal(r5?.source, 'p5')
    assert.equal(r5?.summaryFull, '汇总季度指标')

    // All levels missing or noise -> null, formatDisplayTitle omits `-`
    const rNone = resolveBotTaskSummary({
      botName: 'CoordBot',
      sessionId: 'sess-coord-1',
      botItems: [],
      lastAssistantMessage: '好的',
      activeChildren: [],
      activityTitle: 'Home',
      prompt: '继续'
    })
    assert.equal(rNone, null)
    assert.equal(formatDisplayTitle({ title: 'CoordBot' }), 'CoordBot')
    assert.equal(
      formatDisplayTitle({ title: 'CoordBot', taskSummary: '整理发布说明', taskSummaryFull: '整理季度发布说明完整版' }),
      'CoordBot - 整理发布说明'
    )
    assert.equal(
      formatDisplayTitle(
        { title: 'CoordBot', taskSummary: '整理发布说明', taskSummaryFull: '整理季度发布说明完整版' },
        { full: true }
      ),
      'CoordBot - 整理季度发布说明完整版'
    )
  })

  test('P1 matches chat.id first, then child dispatchId links, ignores other chats and closed items', () => {
    const resByLink = resolveBotTaskSummary({
      botName: 'CoordBot',
      sessionId: 'sess-a',
      childDispatchIds: new Set(['ctx_child99']),
      botItems: [
        {
          number: 10,
          title: '其他聊天的任务',
          status: 'in_progress',
          chat: { id: 'sess-other' },
          updatedAt: 9000
        },
        {
          number: 11,
          title: '已关闭的历史任务',
          status: 'done',
          chat: { id: 'sess-a' },
          updatedAt: 8000
        },
        {
          number: 12,
          title: '通过子派单命中的任务',
          status: 'in_progress',
          chat: { id: 'sess-other-2' },
          links: [{ kind: 'dispatch', ref: 'ctx_child99', state: 'working' }],
          updatedAt: 7000
        }
      ],
      lastAssistantMessage: '',
      activeChildren: []
    })
    assert.equal(resByLink?.source, 'p1')
    assert.equal(resByLink?.summaryFull, '通过子派单命中的任务')

    // Direct chat.id match beats dispatch link match
    const resByChat = resolveBotTaskSummary({
      botName: 'CoordBot',
      sessionId: 'sess-a',
      childDispatchIds: new Set(['ctx_child99']),
      botItems: [
        {
          number: 12,
          title: '通过子派单命中的任务',
          status: 'in_progress',
          chat: { id: 'sess-other-2' },
          links: [{ kind: 'dispatch', ref: 'ctx_child99', state: 'working' }],
          updatedAt: 9000
        },
        {
          number: 13,
          title: '直接匹配当前会话的任务',
          status: 'in_progress',
          chat: { id: 'chat:sess-a' },
          updatedAt: 6000
        }
      ],
      lastAssistantMessage: '',
      activeChildren: []
    })
    assert.equal(resByChat?.source, 'p1')
    assert.equal(resByChat?.summaryFull, '直接匹配当前会话的任务')
  })

  test('P2 extracts markdown item links from lastAssistantMessage and skips too-short placeholders', () => {
    assert.equal(
      extractItemLinkSummary('已更新 [详情](item:1) 和 [优化首页加载性能](item:24)，请查看。', 'AssistantBot'),
      '优化首页加载性能'
    )
    assert.equal(extractItemLinkSummary('没有任何链接的普通回复', 'AssistantBot'), null)
  })

  test('P3 handles single child prefix stripping, shared run objective, and stable multi-child ordering', () => {
    assert.equal(
      cleanWorkerTaskTitle('任务规格：只读可行性核查 — 优化侧栏标题展示', 'CoordBot'),
      '优化侧栏标题展示'
    )
    assert.equal(cleanWorkerTaskTitle('任务规格：实现登录接口单测', 'CoordBot'), '实现登录接口单测')

    // Multi-child sharing a single runId -> uses run.objective
    const sharedRun = resolveBotTaskSummary({
      botName: 'CoordBot',
      sessionId: 'sess-boss',
      lastAssistantMessage: '',
      activeChildren: [
        { id: 'w-1', title: '子任务一', stateStartedAt: 1000, updatedAt: 5000, runIds: ['run_alpha'] },
        { id: 'w-2', title: '子任务二', stateStartedAt: 2000, updatedAt: 6000, runIds: ['run_alpha'] }
      ],
      runObjectives: new Map([['run_alpha', '完成支付网关幂等改造与回归测试']])
    })
    assert.equal(sharedRun?.source, 'p3')
    assert.equal(sharedRun?.summaryFull, '完成支付网关幂等改造与回归测试')

    // Multi-child across different runs -> stable ordering by earliest stateStartedAt + `等N项`, immune to updatedAt jitter
    const poll1 = resolveBotTaskSummary({
      botName: 'CoordBot',
      sessionId: 'sess-boss',
      lastAssistantMessage: '',
      activeChildren: [
        { id: 'w-2', title: '构建镜像加速', stateStartedAt: 2000, updatedAt: 9000, runIds: ['run_b'] },
        { id: 'w-1', title: '修复登录重定向', stateStartedAt: 1000, updatedAt: 5000, runIds: ['run_a'] }
      ]
    })
    const poll2 = resolveBotTaskSummary({
      botName: 'CoordBot',
      sessionId: 'sess-boss',
      lastAssistantMessage: '',
      activeChildren: [
        { id: 'w-2', title: '构建镜像加速', stateStartedAt: 2000, updatedAt: 4000, runIds: ['run_b'] },
        { id: 'w-1', title: '修复登录重定向', stateStartedAt: 1000, updatedAt: 9500, runIds: ['run_a'] }
      ]
    })
    assert.equal(poll1?.source, 'p3')
    assert.equal(poll1?.summaryFull, '修复登录重定向等2项')
    assert.equal(poll2?.summaryFull, poll1?.summaryFull)
  })

  test('P4 cleans non-Home activityTitle and rejects Home, bare bot name, and absolute paths', () => {
    assert.equal(cleanActivityTitle('Home', 'DocBot'), null)
    assert.equal(cleanActivityTitle('主聊天', 'DocBot'), null)
    assert.equal(cleanActivityTitle('Home Chat', 'DocBot'), null)
    assert.equal(cleanActivityTitle('DocBot', 'DocBot'), null)
    assert.equal(cleanActivityTitle('/Users/demo/workspace/app', 'DocBot'), null)
    assert.equal(cleanActivityTitle('C:\\Projects\\web-client', 'DocBot'), null)
    assert.equal(cleanActivityTitle('Alice: [评审] /review 核查接口权限字段', 'DocBot'), '核查接口权限字段')
    assert.equal(cleanActivityTitle('群: 研发讨论组 (oc_demo123456) : 排查定时任务告警', 'DocBot'), '排查定时任务告警')
  })

  test('P5 filters Orca/system/mail/URL/filler noise, prefers inbox.subject for handoff/question, and converges at first sentence', () => {
    assert.equal(cleanPromptOrSubject('[Orca: first run bootstrap check]', 'AssistantBot'), null)
    assert.equal(
      cleanPromptOrSubject('You are working inside Orca, a multi-agent IDE. Your task ID is: task_123', 'AssistantBot'),
      null
    )
    assert.equal(cleanPromptOrSubject('SessionStart hook failed with exit code 1', 'AssistantBot'), null)
    assert.equal(cleanPromptOrSubject('继续', 'AssistantBot'), null)
    assert.equal(cleanPromptOrSubject('你好', 'AssistantBot'), null)
    assert.equal(cleanPromptOrSubject('你好啊', 'AssistantBot'), null)
    assert.equal(cleanPromptOrSubject('11', 'AssistantBot'), null)
    assert.equal(cleanPromptOrSubject('ok', 'AssistantBot'), null)
    assert.equal(cleanPromptOrSubject('没问题', 'AssistantBot'), null)
    assert.equal(cleanPromptOrSubject('好的', 'AssistantBot'), null)
    assert.equal(cleanPromptOrSubject('https://example.com/docs/123 [Image #1]', 'AssistantBot'), null)

    // Inter-agent handoff/question prefers inbox.subject
    const mailPrompt = '──── From: COORD (bot:CoordBot) (handoff) ────\n请查收附件并开始处理'
    assert.equal(
      cleanPromptOrSubject(mailPrompt, 'DocBot', {
        mailType: 'handoff',
        inboxSubject: '整理 v1.2 版本变更日志'
      }),
      '整理 v1.2 版本变更日志'
    )
    // Status callback envelope without handoff subject is filtered out
    assert.equal(
      cleanPromptOrSubject('──── From: WORKER (dispatch:ctx_1) (status) ────\n进度 50%', 'DocBot', {
        mailType: 'status'
      }),
      null
    )

    // Strips colloquial leading words, slash commands, group IDs, URLs, and stops at first natural sentence boundary
    assert.equal(
      cleanPromptOrSubject(
        '你好！呃，请帮我看一下 /review https://example.com/pr/42 登录态过期刷新问题。顺便再看看另外三个模块。',
        'AssistantBot'
      ),
      '登录态过期刷新问题'
    )
    assert.equal(
      cleanPromptOrSubject('你看能不能帮我汇总本周性能指标，并生成对比表？下周例会要用。', 'AssistantBot'),
      '汇总本周性能指标，并生成对比表'
    )
    assert.equal(
      cleanPromptOrSubject('群: 测试群 (oc_demo987654) : [Image #2] 请排查导出报表乱码问题\n补充日志如下', 'AssistantBot'),
      '排查导出报表乱码问题'
    )
  })

  test('BotItemCache enforces 45s TTL, updatedAt invalidation, manual refresh bypass, inactive pruning, and max 3 fetches per poll', () => {
    const cache = new BotItemCache(45_000, 3)
    const t0 = 100_000

    cache.set('BotA', [{ number: 1, title: '任务A', status: 'in_progress' }], 's1:1000', t0)
    assert.equal(cache.isFresh('BotA', 's1:1000', t0 + 30_000, false), true)
    assert.equal(cache.isFresh('BotA', 's1:1000', t0 + 45_001, false), false) // TTL expired
    assert.equal(cache.isFresh('BotA', 's1:2000', t0 + 5_000, false), false) // updatedAt changed
    assert.equal(cache.isFresh('BotA', 's1:1000', t0 + 5_000, true), false) // manual refresh bypass

    // Inactive pruning removes closed/idle bots
    cache.set('BotIdle', [{ number: 2, title: '旧任务', status: 'in_progress' }], 's2:1000', t0)
    cache.pruneInactive(new Set(['bota']))
    assert.equal(cache.get('BotIdle'), undefined)
    assert.ok(cache.get('BotA'))

    // selectBotsToFetch skips bots with P2 hit, skips fresh cache, and caps at 3 per poll
    const toFetch = selectBotsToFetch({
      sessions: [
        { id: 's1', title: 'BotA', botName: 'BotA', rawState: 'working', lastAssistantMessage: '', updatedAt: 1000 },
        {
          id: 's-p2',
          title: 'BotP2',
          botName: 'BotP2',
          rawState: 'done',
          lastAssistantMessage: '已完成 [已有链接摘要](item:9)',
          updatedAt: 1000
        },
        { id: 's-b', title: 'BotB', botName: 'BotB', rawState: 'working', lastAssistantMessage: '', updatedAt: 1000 },
        { id: 's-c', title: 'BotC', botName: 'BotC', rawState: 'waiting', lastAssistantMessage: '', updatedAt: 1000 },
        { id: 's-d', title: 'BotD', botName: 'BotD', rawState: 'done', lastAssistantMessage: '', updatedAt: 1000 },
        { id: 's-e', title: 'BotE', botName: 'BotE', rawState: 'working', lastAssistantMessage: '', updatedAt: 1000 }
      ],
      activeSessionIds: new Set(['s-p2', 's-d']),
      cache,
      nowMs: t0 + 10_000,
      bypassCache: false,
      alreadyFetchedCount: 0
    })

    // BotA is fresh in cache -> skipped; BotP2 hits P2 -> skipped; BotB, BotC, BotD, BotE eligible -> capped at 3
    assert.equal(toFetch.length, 3)
    assert.deepEqual(toFetch, ['BotB', 'BotC', 'BotD'])

    // Respects remaining budget when some bots were already prefetched in the main Promise.all
    const remaining = selectBotsToFetch({
      sessions: [
        { id: 's-b', title: 'BotB', botName: 'BotB', rawState: 'working', lastAssistantMessage: '', updatedAt: 1000 },
        { id: 's-c', title: 'BotC', botName: 'BotC', rawState: 'working', lastAssistantMessage: '', updatedAt: 1000 },
        { id: 's-d', title: 'BotD', botName: 'BotD', rawState: 'working', lastAssistantMessage: '', updatedAt: 1000 }
      ],
      activeSessionIds: new Set(),
      cache,
      nowMs: t0 + 10_000,
      bypassCache: false,
      alreadyFetchedCount: 2,
      skipBots: new Set(['botb'])
    })
    assert.deepEqual(remaining, ['BotC'])
  })

  test('DEFAULT_SUMMARY_MAX_UNITS targets compact noun-phrase budget (18..24)', () => {
    assert.ok(DEFAULT_SUMMARY_MAX_UNITS >= 18 && DEFAULT_SUMMARY_MAX_UNITS <= 24)
  })

  test('compactToNounPhrase converts verbose task sentences into ultra-compact noun phrases with zero punctuation or ellipsis', () => {
    const BANNED_PUNCT_RE = /[，,：:；;。、！!？?"'“”‘’「」『』《》<>（）()【】\[\]{}…]/

    // Pattern A: double-verb prefix + middle action/modifier compression -> `<product> 父层摘要` (no duplicate action)
    assert.equal(
      compactToNounPhrase('评估并改造 review-board 父层级标题增加简短任务摘要'),
      'review-board 父层摘要'
    )
    assert.equal(
      compactToNounPhrase('评估并改造 acme-review-board 父层级标题增加简短任务摘要'),
      'review-board 父层摘要'
    )

    // Pattern B: colon/comma explanation convergence -> core topic noun phrase
    assert.equal(
      compactToNounPhrase('纯净模式：我指定一种风格，包括镜头、色调、字幕与节奏控制'),
      '纯净模式'
    )
    assert.equal(
      compactToNounPhrase('纯净模式：改造输出流程，包括镜头与节奏'),
      '纯净模式改造'
    )
    const patternBPrompt = resolveBotTaskSummary({
      botName: 'StyleBot',
      sessionId: 'sess-pattern-b',
      phase: 'working',
      prompt: '纯净模式: 我指定一种默认配置，包括字号与间距',
      lastAssistantMessage: ''
    })
    assert.equal(patternBPrompt?.summary, '纯净模式')
    assert.equal(patternBPrompt?.summaryFull, '纯净模式: 我指定一种默认配置，包括字号与间距')

    // Pattern C: `<tool> Skill，正式支持...` / `已完成 <tool> Skill ...升级`
    assert.equal(
      compactToNounPhrase('alpha-video Skill，正式支持多角色连续性与镜头锁定'),
      'alpha-video Skill优化'
    )
    const patternCOutcome = resolveBotTaskSummary({
      botName: 'MediaBot',
      sessionId: 'sess-pattern-c',
      phase: 'review',
      lastAssistantMessage: '已完成 alpha-video Skill 画面连续性升级。之前的问题是每段视频只引用人物图片。'
    })
    assert.equal(patternCOutcome?.summary, 'alpha-video Skill升级')
    assert.equal(patternCOutcome?.summaryFull, 'alpha-video Skill 画面连续性升级')

    // 3-segment long slug compresses cleanly within budget while keeping Skill升级
    const longSlugOutcome = compactToNounPhrase('ai-media-video Skill 画面连续性升级')
    assert.ok(displayWidth(longSlugOutcome) <= DEFAULT_SUMMARY_MAX_UNITS, `width exceeded: "${longSlugOutcome}"`)
    assert.ok(longSlugOutcome.endsWith('Skill升级'), `expected Skill升级 suffix, got "${longSlugOutcome}"`)

    // Leading verbs stripped & nominalized cleanly without duplicating head nouns
    assert.equal(compactToNounPhrase('排查并修复登录态过期刷新问题'), '登录态过期刷新修复')
    assert.equal(compactToNounPhrase('分析并优化首页加载性能'), '首页加载性能优化')
    assert.equal(compactToNounPhrase('调研并设计多模型路由方案'), '多模型路由方案')
    assert.equal(compactToNounPhrase('优化首页性能优化'), '首页性能优化')
    assert.equal(compactToNounPhrase('排查构建缓慢原因'), '构建缓慢排查')
    assert.equal(compactToNounPhrase('整理季度发布说明'), '季度发布说明')
    assert.equal(compactToNounPhrase('补充鉴权单测'), '鉴权单测')
    assert.equal(compactToNounPhrase('巡检数据库慢查询等2项'), '数据库慢查询巡检等2项')

    // Strict zero-punctuation and zero-ellipsis invariant across messy & ultra-long inputs
    const messyInputs = [
      '评估并改造 review-board 父层级标题增加简短任务摘要',
      '纯净模式：我指定一种风格，包括镜头、色调、字幕...',
      'alpha-video Skill，正式支持（多角色）“连续性”！',
      '排查并修复「登录回调」异常；顺便检查缓存？',
      '梳理全链路分布式事务幂等补偿机制与多区域容灾回滚演练超级详细实施方案完整版……',
      'Fix OAuth callback redirect loop on mobile devices with custom tabs...',
      '开发（新版）导出报表：支持 CSV、Excel、PDF 等多种格式。'
    ]
    for (const raw of messyInputs) {
      const out = compactToNounPhrase(raw)
      assert.ok(out.length > 0, `expected non-empty summary for "${raw}"`)
      assert.ok(
        displayWidth(out) <= DEFAULT_SUMMARY_MAX_UNITS,
        `expected width <= ${DEFAULT_SUMMARY_MAX_UNITS}, got ${displayWidth(out)} for "${out}"`
      )
      assert.ok(!BANNED_PUNCT_RE.test(out), `banned punctuation found in "${out}" (from "${raw}")`)
      assert.ok(!out.includes('...') && !out.includes('..'), `ascii ellipsis found in "${out}" (from "${raw}")`)
    }
  })

  test('stripTemplateTitlePrefixes removes layered template prefixes and falls back when remainder is too short', () => {
    assert.equal(stripTemplateTitlePrefixes('任务规格：实现侧栏父子标题宽度微调'), '实现侧栏父子标题宽度微调')
    assert.equal(stripTemplateTitlePrefixes('子任务规格：优化登录接口缓存'), '优化登录接口缓存')
    assert.equal(stripTemplateTitlePrefixes('# 任务目标：梳理接口幂等方案'), '梳理接口幂等方案')
    assert.equal(stripTemplateTitlePrefixes('需求规格 - 新增导出报表功能'), '新增导出报表功能')
    assert.equal(stripTemplateTitlePrefixes('Task: Fix OAuth callback loop'), 'Fix OAuth callback loop')
    assert.equal(stripTemplateTitlePrefixes('Spec - Add panel width unit tests'), 'Add panel width unit tests')
    assert.equal(stripTemplateTitlePrefixes('【只读核查】# 任务规格：Task: 验证路由边界'), '验证路由边界')
    assert.equal(stripTemplateTitlePrefixes('【后端】子任务：排查连接池抖动'), '排查连接池抖动')

    // Preserves non-template prefixes like conventional commits
    assert.equal(stripTemplateTitlePrefixes('feat: add dark theme toggle'), 'feat: add dark theme toggle')

    // Falls back to original when stripping leaves empty or insufficient remainder
    assert.equal(stripTemplateTitlePrefixes('任务规格：'), '任务规格：')
    assert.equal(stripTemplateTitlePrefixes('【紧急】'), '【紧急】')
    assert.equal(stripTemplateTitlePrefixes('Task: a'), 'Task: a')
    assert.equal(stripTemplateTitlePrefixes('【后端】任务：'), '【后端】任务：')

    // formatDisplayTitle strips template prefixes in display mode, preserves raw title in full mode, and never mutates input
    const card = { title: '任务规格：实现侧栏宽度微调' }
    assert.equal(formatDisplayTitle(card), '实现侧栏宽度微调')
    assert.equal(formatDisplayTitle(card, { full: true }), '任务规格：实现侧栏宽度微调')
    assert.equal(card.title, '任务规格：实现侧栏宽度微调')
  })

  test('multi-turn reused chat prefers current-turn outcome/prompt over stale activityTitle and respects working vs review/done phase', () => {
    // Outcome extraction strips markdown bold, backticks, emoji, leading verbs, and trailing courtesy
    assert.equal(
      extractAssistantOutcomeSummary(
        '已完成 **media-pipeline** Skill 画面连续性升级。之前的问题是每段视频只引用人物图片。',
        'MediaBot'
      ),
      'media-pipeline Skill 画面连续性升级'
    )
    assert.equal(
      extractAssistantOutcomeSummary('✅ 已修复 `auth.ts` 登录态刷新死循环问题，请查收。', 'DevBot'),
      'auth.ts 登录态刷新死循环问题'
    )
    assert.equal(
      extractAssistantOutcomeSummary('已将侧栏父子标题宽度预算放宽并补齐单测。', 'DevBot'),
      '侧栏父子标题宽度预算放宽并补齐单测'
    )
    // Generic / non-substantive outcomes return null
    assert.equal(extractAssistantOutcomeSummary('已完成。', 'DevBot'), null)
    assert.equal(extractAssistantOutcomeSummary('已完成初稿。', 'DevBot'), null)
    assert.equal(extractAssistantOutcomeSummary('已完成本次修改，请确认。', 'DevBot'), null)
    assert.equal(extractAssistantOutcomeSummary('已派发执行子任务。', 'DevBot'), null)

    // Review/done phase: fresh outcome beats stale activity.title from earlier turn
    const reviewOutcome = resolveBotTaskSummary({
      botName: 'MediaBot',
      sessionId: 'sess-reused-1',
      phase: 'review',
      activityTitle: '现在做 AI 产品演示脚本',
      prompt: '继续',
      lastAssistantMessage: '已完成 media-pipeline Skill 画面连续性升级。之前的问题是只引用了人物图。'
    })
    assert.equal(reviewOutcome?.source, 'p4')
    assert.equal(reviewOutcome?.summaryFull, 'media-pipeline Skill 画面连续性升级')
    assert.ok(reviewOutcome?.summary.endsWith('Skill升级'))
    assert.ok(displayWidth(reviewOutcome?.summary || '') <= DEFAULT_SUMMARY_MAX_UNITS)

    // Review/done phase: when reply has no outcome cue, valid current-turn prompt beats stale activity.title
    const reviewPrompt = resolveBotTaskSummary({
      botName: 'MediaBot',
      sessionId: 'sess-reused-2',
      phase: 'done',
      activityTitle: '现在做 AI 产品演示脚本',
      prompt: '请帮我对比两套字幕对齐方案的差异',
      lastAssistantMessage: '两套方案的对比维度如下：1. 延迟；2. 精度。'
    })
    assert.equal(reviewPrompt?.source, 'p4')
    assert.equal(reviewPrompt?.summaryFull, '对比两套字幕对齐方案的差异')

    // Working phase: valid current-turn prompt beats stale activity.title AND ignores previous-turn lastAssistantMessage
    const workingPrompt = resolveBotTaskSummary({
      botName: 'MediaBot',
      sessionId: 'sess-reused-3',
      phase: 'working',
      activityTitle: '现在做 AI 产品演示脚本',
      prompt: '帮我排查导出 MP4 音画不同步问题',
      lastAssistantMessage: '已完成上一轮封面文案调整。'
    })
    assert.equal(workingPrompt?.source, 'p4')
    assert.equal(workingPrompt?.summaryFull, '排查导出 MP4 音画不同步问题')
    assert.ok(!workingPrompt?.summary.includes('…') && !workingPrompt?.summary.includes('...'))

    // Working phase: continuation/confirmation prompt falls back to cleaned activity.title (still ignores previous-turn reply)
    const workingFallback = resolveBotTaskSummary({
      botName: 'MediaBot',
      sessionId: 'sess-reused-4',
      phase: 'working',
      activityTitle: '现在做 AI 视频字幕对齐工具',
      prompt: '按推荐改',
      lastAssistantMessage: '已完成上一轮封面文案调整。'
    })
    assert.equal(workingFallback?.source, 'p5')
    assert.equal(workingFallback?.summaryFull, 'AI 视频字幕对齐工具')
  })

  test('unified cleaning strips colloquial prefixes and markdown without emptying short meaningful phrases', () => {
    assert.equal(cleanActivityTitle('现在做 **AI 视频** 字幕校准', 'MediaBot'), 'AI 视频 字幕校准')
    assert.equal(cleanActivityTitle('我现在想优化 `build_pipeline` 缓存', 'DevBot'), '优化 build_pipeline 缓存')
    assert.equal(cleanActivityTitle('# 任务规格：继续帮我整理发布清单', 'DocBot'), '整理发布清单')

    // Preserves short phrases instead of emptying them when stripping leaves insufficient text
    assert.equal(cleanActivityTitle('现在做AI', 'MediaBot'), '现在做AI')
    assert.equal(cleanActivityTitle('现在做图', 'MediaBot'), '现在做图')
    assert.equal(cleanPromptOrSubject('我想看书', 'ReadBot'), '我想看书')

    // Pure colloquial / confirmation phrases still degrade to null
    assert.equal(cleanPromptOrSubject('请帮我', 'DevBot'), null)
    assert.equal(cleanPromptOrSubject('继续帮我', 'DevBot'), null)
    assert.equal(cleanPromptOrSubject('麻烦你', 'DevBot'), null)
    assert.equal(cleanPromptOrSubject('按推荐改', 'DevBot'), null)
    assert.equal(cleanPromptOrSubject('按方案一做', 'DevBot'), null)
  })
})
