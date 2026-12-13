// Orca right-sidebar Review Board panel (Chinese, high information scent).
// Primary view shows ONLY「待我审查」and「进行中」.
// 「已完成」is hidden by default and only shown when enabled in plugin settings.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  Input,
  Markdown,
  plugin,
  read,
  RelativeTime,
  Row,
  Select,
  Separator,
  set,
  Spinner,
  Stack,
  Text,
  update,
  type PanelContext
} from 'orca'
import type { BoardSnapshot, ReviewCard, WorkspaceScopeSetting } from './protocol'
import { buildWorkingTree, countWorkingTreeCards, type WorkingTreeNode } from './state'
import {
  DEFAULT_SUMMARY_MAX_UNITS,
  displayWidth,
  formatDisplayTitle,
  truncateByDisplayWidth
} from './summary'

const ALL_WORKSPACES = '__all__'
const FOCUSED_WORKSPACE = '__focused__'
const TOP_LEVEL_WORKING_EMOJI = '💠'

const board = atom<BoardSnapshot | null>(null)
const loading = atom<boolean>(true)
const workspaceFilter = atom<string>('workspaceFilter', ALL_WORKSPACES, { persist: 'plugin' })
const lastSettingsScope = atom<WorkspaceScopeSetting | null>('lastSettingsScope', null, { persist: 'plugin' })
const workingExpandedOverrides = atom<Record<string, boolean>>('workingExpandedOverrides', {}, { persist: 'plugin' })
const notice = atom<{ tone: 'success' | 'warning' | 'danger' | 'neutral'; text: string } | null>(null)
const replyingId = atom<string | null>(null)
const replyDraft = atom<string>('')
const busyIds = atom<Record<string, boolean>>({})
const expandedId = atom<string | null>(null)
const expandedUpdatedAt = atom<number>(0)
const expandedText = atom<string>('')
const loadingDetail = atom<boolean>(false)

let detailSeq = 0

function setBusy(id: string, flag: boolean): void {
  update(busyIds, (prev) => {
    const next = { ...prev }
    if (flag) next[id] = true
    else delete next[id]
    return next
  })
}

function toggleWorkingNode(id: string, currentlyExpanded: boolean): void {
  update(workingExpandedOverrides, (prev) => ({
    ...prev,
    [id]: !currentlyExpanded
  }))
}

function formatWorkingParentTitle(card: ReviewCard, statusLabel: string): string {
  // Keep working parent title compact so noun-phrase summaries render cleanly on 300px/360px sidebars without ellipsis.
  const totalTitleBudget = Math.max(24, 44 - displayWidth(statusLabel))
  if (card.taskSummary) {
    const summaryBudget = Math.max(
      18,
      Math.min(DEFAULT_SUMMARY_MAX_UNITS, totalTitleBudget - displayWidth(card.title) - 3)
    )
    return formatDisplayTitle(card, { maxSummaryUnits: summaryBudget })
  }
  return truncateByDisplayWidth(formatDisplayTitle(card), totalTitleBudget)
}

function fullTitleTooltip(card: ReviewCard): string | undefined {
  if (card.taskSummaryFull) return formatDisplayTitle(card, { full: true })
  const raw = (card.title || '').trim()
  if (raw && formatDisplayTitle(card) !== raw) return raw
  return undefined
}

function agentLabel(agent: string): string {
  const map: Record<string, string> = {
    antigravity: 'Antigravity',
    codex: 'Codex',
    claude: 'Claude',
    opencode: 'OpenCode',
    cursor: 'Cursor'
  }
  return map[agent.toLowerCase()] || agent
}

function syncScopeSetting(snap: BoardSnapshot): void {
  const nextScope = snap.settings.workspaceScope
  const prevScope = read(lastSettingsScope)
  if (prevScope === nextScope) return
  set(lastSettingsScope, nextScope)
  const current = read(workspaceFilter)
  if (current === ALL_WORKSPACES || current === FOCUSED_WORKSPACE) {
    set(workspaceFilter, nextScope === 'focused' ? FOCUSED_WORKSPACE : ALL_WORKSPACES)
  }
}

function reconcileTransientUi(snap: BoardSnapshot): void {
  const repId = read(replyingId)
  if (repId) {
    const card = snap.cards.find((c) => c.id === repId)
    // Only discard an unsent reply draft if the card is gone or explicitly completed (preserve draft during transient flickers).
    if (!card || card.bucket === 'done') {
      set(replyingId, null)
      set(replyDraft, '')
    }
  }
  const expId = read(expandedId)
  if (expId) {
    const card = snap.cards.find((c) => c.id === expId)
    if (!card || card.bucket !== 'review' || (card.updatedAt > 0 && card.updatedAt !== read(expandedUpdatedAt))) {
      set(expandedId, null)
      set(expandedUpdatedAt, 0)
      set(expandedText, '')
      set(loadingDetail, false)
    }
  }
}

function applySnapshot(snap: BoardSnapshot): void {
  set(board, snap)
  syncScopeSetting(snap)
  reconcileTransientUi(snap)
  set(loading, false)
}

async function fetchBoard(refresh: boolean): Promise<void> {
  if (!read(board)) set(loading, true)
  try {
    const snap = await plugin.request('board.get', { refresh })
    applySnapshot(snap)
    if (refresh) set(notice, null)
  } catch (err) {
    set(notice, { tone: 'danger', text: `刷新失败：${(err as Error).message}` })
    set(loading, false)
  }
}

async function handleComplete(id: string): Promise<void> {
  setBusy(id, true)
  try {
    const res = await plugin.request('card.complete', { id })
    if (res.snapshot) applySnapshot(res.snapshot)
    if (res.ok) {
      set(notice, null)
    } else {
      set(notice, { tone: 'danger', text: res.message || '确认完成失败' })
    }
  } catch (err) {
    set(notice, { tone: 'danger', text: `确认完成失败：${(err as Error).message}` })
  } finally {
    setBusy(id, false)
  }
}

async function handleReopen(id: string): Promise<void> {
  setBusy(id, true)
  try {
    const res = await plugin.request('card.reopen', { id })
    if (res.snapshot) applySnapshot(res.snapshot)
    if (res.ok) {
      set(notice, null)
    } else {
      set(notice, { tone: 'danger', text: res.message || '移回待审失败' })
    }
  } catch (err) {
    set(notice, { tone: 'danger', text: `移回待审失败：${(err as Error).message}` })
  } finally {
    setBusy(id, false)
  }
}

async function handleOpen(id: string): Promise<void> {
  setBusy(id, true)
  try {
    const res = await plugin.request('card.open', { id })
    if (res.message) {
      set(notice, { tone: res.ok ? 'neutral' : 'warning', text: res.message })
    } else if (res.ok) {
      set(notice, null)
    }
  } catch (err) {
    set(notice, { tone: 'danger', text: `打开工作区失败：${(err as Error).message}` })
  } finally {
    setBusy(id, false)
  }
}

async function handleToggleDetail(card: ReviewCard): Promise<void> {
  if (read(expandedId) === card.id) {
    detailSeq += 1
    set(expandedId, null)
    set(expandedUpdatedAt, 0)
    set(expandedText, '')
    set(loadingDetail, false)
    return
  }
  const reqId = ++detailSeq
  set(expandedId, card.id)
  set(expandedUpdatedAt, card.updatedAt)
  set(expandedText, card.replyPreview)
  set(loadingDetail, true)
  try {
    const res = await plugin.request('card.detail', { id: card.id })
    if (detailSeq === reqId && read(expandedId) === card.id) {
      set(expandedText, res.ok ? res.text : res.error || card.replyPreview || '读取失败')
    }
  } catch (err) {
    if (detailSeq === reqId && read(expandedId) === card.id) {
      set(expandedText, `读取失败：${(err as Error).message}`)
    }
  } finally {
    if (detailSeq === reqId) {
      set(loadingDetail, false)
    }
  }
}

async function handleSendReply(id: string): Promise<void> {
  const text = read(replyDraft).trim()
  if (!text) return
  setBusy(id, true)
  try {
    const res = await plugin.request('card.reply', { id, text })
    if (res.snapshot) applySnapshot(res.snapshot)
    if (res.ok) {
      set(replyingId, null)
      set(replyDraft, '')
      set(notice, null)
    } else {
      set(notice, { tone: 'danger', text: res.message || '发送回复失败' })
    }
  } catch (err) {
    set(notice, { tone: 'danger', text: `发送回复失败：${(err as Error).message}` })
  } finally {
    setBusy(id, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('board.changed', (snap) => {
      applySnapshot(snap)
    })
  )
  void fetchBoard(true)
}

function ReviewCardView({
  card,
  showLastReply
}: {
  card: ReviewCard
  showLastReply: boolean
}) {
  const isBusy = Boolean(read(busyIds)[card.id])
  const isReplying = read(replyingId) === card.id
  const isExpanded = read(expandedId) === card.id
  const detail = read(expandedText)
  const detailLoading = read(loadingDetail)
  const draft = read(replyDraft)
  const displayTime = card.reviewSinceAt ?? card.updatedAt

  return (
    <Box
      direction="column"
      gap="xs"
      padding="sm"
      border={card.needsDecision ? 'danger' : 'warning'}
      radius="md"
      background="card"
    >
      <Row justify="between" align="center" gap="xs">
        <Box grow minWidth={0}>
          <Text weight="semibold" truncate>
            {formatDisplayTitle(card)}
          </Text>
        </Box>
        <Box shrink={false}>
          <Badge tone={card.needsDecision ? 'danger' : 'warning'}>
            {card.needsDecision ? '需你拍板' : '待审查'}
          </Badge>
        </Box>
      </Row>

      <Row justify="between" align="center" gap="xs" wrap>
        <Text size="xs" muted>
          {card.workspace} / {agentLabel(card.agent)}
        </Text>
        {displayTime > 0 ? (
          <Text size="xs" muted>
            <RelativeTime at={displayTime} muted />
          </Text>
        ) : null}
      </Row>

      {showLastReply && (isExpanded || card.replyPreview) ? (
        isExpanded ? (
          <Box direction="column" gap="xs" padding="xs" background="muted" radius="sm" maxHeight={260} scroll="y">
            {detailLoading ? <Spinner label="读取完整回复" /> : <Markdown content={detail} />}
          </Box>
        ) : (
          <Text size="xs" muted>
            {card.replyPreview}
          </Text>
        )
      ) : null}

      <Row gap="xs" wrap align="center">
        {!card.needsDecision ? (
          <Button
            size="xs"
            tone="success"
            variant="solid"
            icon="check"
            disabled={isBusy}
            onPress={() => handleComplete(card.id)}
          >
            确认完成
          </Button>
        ) : null}
        <Button
          size="xs"
          tone={card.needsDecision ? 'danger' : undefined}
          variant={card.needsDecision ? 'solid' : 'outline'}
          icon="open-external"
          tooltip={fullTitleTooltip(card)}
          disabled={isBusy}
          onPress={() => handleOpen(card.id)}
        >
          {card.needsDecision ? '去处理' : '去查看'}
        </Button>
        {card.kind === 'chat' ? (
          <Button
            size="xs"
            variant="ghost"
            icon="edit"
            disabled={isBusy}
            onPress={() => {
              if (isReplying) {
                set(replyingId, null)
                set(replyDraft, '')
              } else {
                set(replyingId, card.id)
                set(replyDraft, '')
              }
            }}
          >
            {isReplying ? '收起' : '回复'}
          </Button>
        ) : null}
        {showLastReply ? (
          <Button size="xs" variant="ghost" disabled={isBusy} onPress={() => handleToggleDetail(card)}>
            {isExpanded ? '收起摘要' : '看全文'}
          </Button>
        ) : null}
      </Row>

      {isReplying ? (
        <Row gap="xs" align="center">
          <Box grow>
            <Input
              label="快捷回复"
              labelHidden
              placeholder="输入回复，回车发送"
              value={draft}
              disabled={isBusy}
              onChange={(val) => set(replyDraft, val)}
              onSubmit={() => handleSendReply(card.id)}
            />
          </Box>
          <Button
            size="xs"
            tone="accent"
            variant="solid"
            disabled={isBusy || !draft.trim()}
            onPress={() => handleSendReply(card.id)}
          >
            发送
          </Button>
        </Row>
      ) : null}
    </Box>
  )
}

function WorkingTreeNodeView({ node }: { node: WorkingTreeNode }) {
  const { card } = node
  const isBusy = Boolean(read(busyIds)[card.id])
  const hasChildren = node.children.length > 0
  const expandedMap = read(workingExpandedOverrides)
  const override = expandedMap[card.id]
  const isExpanded = hasChildren && (override !== undefined ? override : Boolean(node.autoExpand))

  const reviewerTag = card.delegatedReviewerName
    ? card.delegatedReviewerName.length <= 8
      ? `交 ${card.delegatedReviewerName} 审`
      : '交上游主控审'
    : null
  const activeCount = Math.max(card.activeChildCount, node.activeDescendantCount)

  const isTopLevel = node.depth === 0
  const badgeTone =
    card.bucket === 'review'
      ? card.needsDecision
        ? 'danger'
        : 'warning'
      : isTopLevel
        ? 'accent'
        : 'neutral'
  const statusLabel =
    card.bucket === 'review'
      ? card.needsDecision
        ? `需你拍板 · ${activeCount} 子任务`
        : `待审查 · ${activeCount} 子任务`
      : activeCount > 0 && card.rawState !== 'working'
        ? `等 ${activeCount} 子任务`
        : card.waitingForChildren && card.rawState !== 'working'
          ? '子任务收尾中'
          : activeCount > 0
            ? `进行中 / ${activeCount} 子任务`
            : reviewerTag ?? '进行中'
  const cardBorder =
    card.bucket === 'review'
      ? card.needsDecision
        ? 'danger'
        : 'warning'
      : isTopLevel
        ? 'accent'
        : true
  const cardBackground = card.bucket === 'review' ? 'card' : isTopLevel ? 'accent' : 'card'
  const baseTitle = hasChildren ? formatWorkingParentTitle(card, statusLabel) : formatDisplayTitle(card)
  const displayTitle = isTopLevel
    ? `${TOP_LEVEL_WORKING_EMOJI} ${baseTitle}`
    : hasChildren
      ? baseTitle
      : `└ ${baseTitle}`

  return (
    <Stack gap="xs">
      <Box
        direction="column"
        gap="xs"
        padding={isTopLevel ? 'sm' : 'xs'}
        border={cardBorder}
        radius="md"
        background={cardBackground}
      >
        <Row justify="between" align="center" gap="xs">
          {hasChildren ? (
            <Box direction="row" gap="none" align="center" grow minWidth={0}>
              <Box shrink={false}>
                <Button
                  size="xs"
                  variant="ghost"
                  tooltip={`${formatDisplayTitle(card, { full: true })}（${isExpanded ? '点击收起子任务' : '点击展开子任务'}）`}
                  onPress={() => toggleWorkingNode(card.id, isExpanded)}
                >
                  {isExpanded ? '▾' : '▸'}
                </Button>
              </Box>
              <Box grow minWidth={0}>
                <Text size={isTopLevel ? undefined : 'xs'} weight={isTopLevel ? 'semibold' : 'regular'} truncate>
                  {displayTitle}
                </Text>
              </Box>
            </Box>
          ) : (
            <Box grow minWidth={0}>
              <Text size={isTopLevel ? undefined : 'xs'} weight={isTopLevel ? 'semibold' : 'regular'} truncate>
                {displayTitle}
              </Text>
            </Box>
          )}
        </Row>
        <Row justify="between" align="center" gap="xs" wrap>
          <Row gap="xs" align="center" wrap>
            <Box shrink={false}>
              <Badge tone={badgeTone}>{statusLabel}</Badge>
            </Box>
            <Text size="xs" muted>
              {card.workspace} / {agentLabel(card.agent)}
              {card.updatedAt > 0 ? ' / ' : ''}
              {card.updatedAt > 0 ? <RelativeTime at={card.updatedAt} muted /> : null}
            </Text>
          </Row>
          <Row gap="xs" align="center">
            {hasChildren ? (
              <Button
                size="xs"
                variant="ghost"
                tooltip={isExpanded ? '收起子任务列表' : '展开查看子任务'}
                onPress={() => toggleWorkingNode(card.id, isExpanded)}
              >
                {`${isExpanded ? '▾' : '▸'} ${node.descendantCount} 个子任务`}
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              icon="open-external"
              tooltip={fullTitleTooltip(card)}
              disabled={isBusy}
              onPress={() => handleOpen(card.id)}
            >
              {card.needsDecision ? '去处理' : '去查看'}
            </Button>
          </Row>
        </Row>
      </Box>

      {hasChildren && isExpanded ? (
        <Box direction="row" gap="xs" align="stretch">
          <Box width={node.depth >= 4 ? 6 : 12} shrink={false} align="center">
            <Separator orientation="vertical" />
          </Box>
          <Box direction="column" gap="xs" grow>
            {node.children.map((child) => (
              <WorkingTreeNodeView key={child.card.id} node={child} />
            ))}
          </Box>
        </Box>
      ) : null}
    </Stack>
  )
}

export default function Panel() {
  const snap = read(board)
  const isLoading = read(loading)
  const selectedWs = read(workspaceFilter)
  const msg = read(notice)

  if (isLoading && !snap) {
    return (
      <Stack gap="md">
        <Row gap="sm" align="center">
          <Spinner label="加载审查看板" />
          <Text muted>正在同步各工作区对话...</Text>
        </Row>
      </Stack>
    )
  }

  const data: BoardSnapshot = snap ?? {
    cards: [],
    workspaces: [],
    focusedWorkspace: null,
    settings: {
      workspaceScope: 'all',
      showCompleted: false,
      showLastReply: true,
      notifyOnReviewReady: false,
      hiddenWorkspaces: []
    },
    counts: { review: 0, working: 0, done: 0 },
    refreshedAt: 0,
    error: null
  }

  const wsOptions = [
    { value: ALL_WORKSPACES, label: `全部工作区（待审 ${data.counts.review} / 运行 ${data.counts.working}）` },
    {
      value: FOCUSED_WORKSPACE,
      label: data.focusedWorkspace ? `跟随当前工作区：${data.focusedWorkspace}` : '跟随当前工作区'
    },
    ...data.workspaces.map((w) => {
      const stats: string[] = []
      if (w.reviewCount > 0) stats.push(`待审 ${w.reviewCount}`)
      if (w.workingCount > 0) stats.push(`运行 ${w.workingCount}`)
      const suffix = stats.length > 0 ? `（${stats.join(' / ')}）` : ''
      return { value: w.name, label: `${w.name}${suffix}` }
    })
  ]

  // Derive effectiveWorkspace strictly from validFilter so dropdown and list never disagree.
  const validFilter = wsOptions.some((o) => o.value === selectedWs) ? selectedWs : ALL_WORKSPACES
  const effectiveWorkspace =
    validFilter === FOCUSED_WORKSPACE
      ? data.focusedWorkspace
      : validFilter === ALL_WORKSPACES
        ? null
        : validFilter

  const visibleCards = effectiveWorkspace
    ? data.cards.filter((c) => c.workspace === effectiveWorkspace)
    : data.cards

  const reviewCards = visibleCards.filter((c) => c.bucket === 'review')
  const workingTree = buildWorkingTree(data.cards, effectiveWorkspace)
  const workingCount = countWorkingTreeCards(workingTree)
  const doneCards = visibleCards.filter((c) => c.bucket === 'done')

  return (
    <Stack gap="md">
      <Row justify="between" align="center" gap="xs">
        <Row gap="xs" align="center" wrap>
          <Heading level={2}>审查看板</Heading>
          <Badge tone={reviewCards.length > 0 ? 'warning' : 'success'}>待审 {reviewCards.length}</Badge>
          {workingCount > 0 ? <Badge tone="accent">进行中 {workingCount}</Badge> : null}
        </Row>
        <IconButton
          icon="refresh"
          label="刷新看板"
          tooltip="立即重新同步对话状态"
          size="xs"
          variant="ghost"
          onPress={() => fetchBoard(true)}
        />
      </Row>

      <Select
        label="筛选工作区"
        labelHidden
        value={validFilter}
        options={wsOptions}
        onChange={(val) => {
          set(workspaceFilter, val)
          set(notice, null)
        }}
      />

      {data.error ? (
        <Callout tone="danger" title="同步受阻" icon="error">
          <Text size="xs">{data.error}</Text>
        </Callout>
      ) : null}

      {msg ? (
        <Callout tone={msg.tone} icon={msg.tone === 'danger' ? 'error' : msg.tone === 'success' ? 'check' : 'info'}>
          <Row justify="between" align="center" gap="xs">
            <Text size="xs">{msg.text}</Text>
            <IconButton icon="close" label="关闭提示" size="xs" variant="ghost" onPress={() => set(notice, null)} />
          </Row>
        </Callout>
      ) : null}

      <Stack gap="sm">
        <Row justify="between" align="center">
          <Heading level={3}>待我审查</Heading>
          <Text size="xs" muted>
            {reviewCards.length} 条
          </Text>
        </Row>

        {reviewCards.length === 0 ? (
          <EmptyState
            icon="check"
            title={effectiveWorkspace ? `「${effectiveWorkspace}」暂无待审查` : '暂无待审查对话'}
            description={
              effectiveWorkspace && data.counts.review > 0
                ? `其他工作区还有 ${data.counts.review} 条待审查对话。`
                : '助手回复后会自动停在这里，直到你回复或手动点「确认完成」。'
            }
          >
            {effectiveWorkspace && data.counts.review > 0 ? (
              <Button size="xs" variant="outline" onPress={() => set(workspaceFilter, ALL_WORKSPACES)}>
                {`查看全部工作区（${data.counts.review}）`}
              </Button>
            ) : null}
          </EmptyState>
        ) : (
          <Stack gap="xs">
            {reviewCards.map((card) => (
              <ReviewCardView key={card.id} card={card} showLastReply={data.settings.showLastReply} />
            ))}
          </Stack>
        )}
      </Stack>

      <Separator />

      <Stack gap="sm">
        <Row justify="between" align="center">
          <Heading level={3}>进行中</Heading>
          <Text size="xs" muted>
            {workingTree.length > 0 && workingTree.length < workingCount
              ? `${workingTree.length} 组 · ${workingCount} 条`
              : `${workingCount} 条`}
          </Text>
        </Row>

        {workingTree.length === 0 ? (
          <Text size="xs" muted>
            当前没有正在运行的对话。
          </Text>
        ) : (
          <Stack gap="xs">
            {workingTree.map((node) => (
              <WorkingTreeNodeView key={node.card.id} node={node} />
            ))}
          </Stack>
        )}
      </Stack>

      {data.settings.showCompleted ? (
        <Stack gap="xs">
          <Separator />
          <Collapsible title={`已完成（${doneCards.length}）`} defaultOpen={false}>
            {doneCards.length === 0 ? (
              <Text size="xs" muted>
                暂无已确认完成的对话。
              </Text>
            ) : (
              <Stack gap="xs">
                {doneCards.map((card) => {
                  const isBusy = Boolean(read(busyIds)[card.id])
                  return (
                    <Row key={card.id} justify="between" align="center" gap="xs">
                      <Box grow minWidth={0}>
                        <Stack gap="none">
                          <Text size="xs" truncate>
                            {formatDisplayTitle(card)}
                          </Text>
                          <Text size="xs" muted>
                            {card.workspace} / {agentLabel(card.agent)}
                          </Text>
                        </Stack>
                      </Box>
                      <Box shrink={false}>
                        <Button
                          size="xs"
                          variant="ghost"
                          tooltip={fullTitleTooltip(card)}
                          disabled={isBusy}
                          onPress={() => handleReopen(card.id)}
                        >
                          移回待审
                        </Button>
                      </Box>
                    </Row>
                  )
                })}
              </Stack>
            )}
          </Collapsible>
        </Stack>
      ) : null}
    </Stack>
  )
}
