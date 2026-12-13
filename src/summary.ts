// Pure local (zero-LLM, zero-network) 5-level task summary extraction, noise cleaning,
// display-width truncation, and on-demand bot item cache planning for bare Bot cards.

export const DEFAULT_SUMMARY_MAX_UNITS = 22
export const BOT_ITEM_CACHE_TTL_MS = 45_000
export const MAX_BOT_ITEM_FETCHES_PER_POLL = 3

export type RawBotItemLink = {
  kind?: string | null
  ref?: string | null
  title?: string | null
  state?: string | null
}

export type RawBotItem = {
  number?: number | null
  title?: string | null
  status?: string | null
  chat?: { id?: string | null; kind?: string | null; title?: string | null } | null
  links?: RawBotItemLink[] | null
  lastActivityAt?: number | null
  updatedAt?: number | null
  createdAt?: number | null
}

export interface SummaryChildInput {
  id: string
  title: string
  psTaskTitle?: string
  activityTitle?: string
  stateStartedAt?: number
  updatedAt: number
  runIds?: readonly string[]
}

export interface BotSummaryInput {
  botName: string
  sessionId: string
  /** Lifecycle phase: `working` ignores previous-turn reply outcomes; `review`/`done` prefers current-turn outcome/prompt over stale activityTitle. */
  phase?: 'working' | 'review' | 'done'
  botItems?: readonly RawBotItem[]
  childDispatchIds?: ReadonlySet<string>
  isSoleOrHomeBotSession?: boolean
  lastAssistantMessage: string
  activeChildren?: readonly SummaryChildInput[]
  runObjectives?: ReadonlyMap<string, string>
  activityTitle?: string
  prompt?: string
  promptMailType?: string
  inboxSubject?: string
  maxSummaryUnits?: number
}

export interface ResolvedBotSummary {
  summary: string
  summaryFull: string
  source: 'p1' | 'p2' | 'p3' | 'p4' | 'p5'
}

const HOME_TITLE_SET = new Set([
  'home',
  '主聊天',
  'home chat',
  'default',
  'new chat',
  '新对话',
  '未命名对话'
])

const FILLER_STOPWORDS = new Set([
  '继续',
  '继续吧',
  '继续处理',
  '继续执行',
  '你好',
  '你好啊',
  '您好',
  '哈喽',
  '嗨',
  '在吗',
  '在么',
  'hello',
  'hi',
  'hey',
  'ok',
  'okay',
  'yes',
  'no',
  'good',
  'fine',
  'sure',
  'thanks',
  'thank you',
  'thx',
  '好的',
  '好',
  '好吧',
  '行',
  '行吧',
  '嗯',
  '嗯嗯',
  '哦',
  '收到',
  '明白',
  '了解',
  '没问题',
  '可以',
  '谢谢',
  '感谢',
  '辛苦了',
  '开始',
  '开始吧',
  '看看',
  '测试',
  'test',
  'ping',
  '天气',
  '详情',
  '查看详情',
  '点击查看',
  '链接',
  '按推荐改',
  '按推荐做',
  '按建议改',
  '按建议做',
  '按这个改',
  '按这个做',
  '按方案改',
  '按方案做',
  '就这么改',
  '就这么做',
  '就这样',
  '就这样吧',
  '照做',
  '照这个改',
  '照这个做',
  '同意',
  '赞同',
  '确认',
  '通过',
  '批准',
  '放行',
  '可以开始',
  '开始改吧',
  '动手吧',
  '改吧',
  '做吧',
  '去吧',
  'lgtm',
  'approve',
  'approved',
  'go ahead',
  'proceed',
  'continue',
  'do it'
])

const CONFIRMATION_CONTINUATION_RE =
  /^(?:按|照|选|用|就按|直接按)(?:推荐|建议|这个|上面|方案[一二三四1234]?)(?:来|做|改|办|执行|处理)?吧?$/

const TECHNICAL_COLON_PREFIXES = new Set([
  'feat',
  'fix',
  'chore',
  'docs',
  'refactor',
  'test',
  'perf',
  'ci',
  'build',
  'style',
  'revert',
  'http',
  'https',
  'file',
  'api',
  'ui',
  'ux',
  'pr',
  'mr',
  'todo',
  'note',
  'wip',
  'rfc',
  'sql',
  'css',
  'html'
])

const CLOSED_ITEM_STATUSES = new Set(['done', 'closed', 'cancelled', 'canceled', 'archived'])
const ACTIVE_MAIL_SUMMARY_TYPES = new Set(['handoff', 'question', 'directive', 'dispatch'])

function bareId(id: string | null | undefined): string {
  return (id || '')
    .replace(/^chat:/i, '')
    .replace(/^orca_session_id:/i, '')
    .replace(/^dispatch:/i, '')
    .trim()
    .toLowerCase()
}

export function charDisplayWidth(codePoint: number): number {
  if (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0x303e) ||
    (codePoint >= 0x3040 && codePoint <= 0x33ff) ||
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0xa960 && codePoint <= 0xa97f) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7ff) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    codePoint >= 0x1f300
  ) {
    return 2
  }
  return 1
}

export function displayWidth(text: string): number {
  let width = 0
  for (const ch of text || '') {
    const cp = ch.codePointAt(0)
    if (cp !== undefined) width += charDisplayWidth(cp)
  }
  return width
}

function sliceByDisplayWidth(text: string, budget: number): string {
  if (budget <= 0) return ''
  const chars = [...text]
  let width = 0
  let cutIdx = 0
  for (let i = 0; i < chars.length; i += 1) {
    const cp = chars[i].codePointAt(0)
    const w = cp !== undefined ? charDisplayWidth(cp) : 1
    if (width + w > budget) break
    width += w
    cutIdx = i + 1
  }

  let out = chars.slice(0, cutIdx).join('')
  // Avoid cutting an ASCII word in half when we stopped mid-word.
  if (cutIdx < chars.length && cutIdx > 0) {
    const prevCh = chars[cutIdx - 1]
    const nextCh = chars[cutIdx]
    if (/[A-Za-z0-9]/.test(prevCh) && /[A-Za-z0-9]/.test(nextCh)) {
      const boundary = out.replace(/[A-Za-z0-9]+$/, '')
      const trimmedBoundary = boundary.replace(/[\s\-—–/:：，,、([（【]+$/u, '').trimEnd()
      if (trimmedBoundary.length > 0) {
        out = trimmedBoundary
      }
    }
  }

  return out.replace(/[\s\-—–/:：，,、([（【.…]+$/u, '').trimEnd()
}

export function truncateByDisplayWidth(text: string, maxUnits: number): string {
  const clean = (text || '').replace(/…|\.{2,}/g, '').replace(/\s+/g, ' ').trim()
  if (!clean || maxUnits <= 0) return ''
  if (displayWidth(clean) <= maxUnits) return clean

  // Preserve trailing `等N项` multi-child count suffix when truncating, with zero ellipsis.
  const multiMatch = clean.match(/^(.*?)\s*(等\d+项)$/)
  if (multiMatch) {
    const prefix = multiMatch[1].trim()
    const suffix = multiMatch[2]
    const suffixWidth = displayWidth(suffix)
    if (prefix && maxUnits >= suffixWidth + 4) {
      const cutPrefix = sliceByDisplayWidth(prefix, maxUnits - suffixWidth)
      if (cutPrefix) return `${cutPrefix}${suffix}`
    }
  }

  return sliceByDisplayWidth(clean, maxUnits)
}

export function isBareBotTitle(title: string, botName?: string): boolean {
  const b = (botName || '').trim()
  const t = (title || '').trim()
  return Boolean(b && t && t.toLowerCase() === b.toLowerCase())
}

function isAbsolutePath(text: string): boolean {
  const t = text.trim()
  return (
    /^\/(?:Users|home|tmp|var|opt|etc|Applications|Volumes|System|Library|usr|bin|sbin)\b/.test(t) ||
    /^\/[^\s/]+\/[^\s/]+/.test(t) ||
    /^~\/\S+/.test(t) ||
    /^[A-Za-z]:\\/.test(t) ||
    /^file:\/\//i.test(t)
  )
}

function isSystemOrHookNoise(text: string): boolean {
  const t = text.trim()
  return (
    /^\[Orca:/i.test(t) ||
    /^You are working inside Orca,\s*a multi-agent IDE\b/i.test(t) ||
    /^(?:Codex\s+)?(?:SessionStart|PreToolUse|PostToolUse|UserPromptSubmit|Stop)\s+hook\b/i.test(t) ||
    /^Hook\s+(?:error|failed)\b/i.test(t)
  )
}

function isValidSummary(text: string, botName?: string): boolean {
  const clean = (text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return false
  if (isAbsolutePath(clean) || isSystemOrHookNoise(clean)) return false

  const lower = clean.toLowerCase()
  if (HOME_TITLE_SET.has(lower)) return false
  if (botName && lower === botName.trim().toLowerCase()) return false

  const normalizedKey = lower
    .replace(/^[\s"'`“”‘’()（）[\]【】<>《》.,!?，。！？：:；;~～\-—–]+|[\s"'`“”‘’()（）[\]【】<>《》.,!?，。！？：:；;~～\-—–]+$/g, '')
    .trim()
  if (!normalizedKey) return false
  if (FILLER_STOPWORDS.has(normalizedKey) || HOME_TITLE_SET.has(normalizedKey)) return false
  if (CONFIRMATION_CONTINUATION_RE.test(normalizedKey)) return false
  if (/^\d+$/.test(normalizedKey)) return false

  const effective = clean.replace(/[^\p{L}\p{N}]/gu, '')
  if (effective.length < 3) return false
  if (/^\d+$/.test(effective)) return false

  const hasCjk = /[぀-ヿ㐀-鿿가-힯]/u.test(effective)
  if (!hasCjk) {
    const letters = effective.replace(/[^A-Za-z]/g, '')
    if (letters.length < 2) return false
  }
  return true
}

const LEADING_DECORATIVE_EMOJI_RE =
  /^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}️‍•·▪▸▾►✓✔✗✘☑️✅]+\s*/gu

function stripCommonInlineNoise(raw: string): string {
  return (raw || '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, ' ')
    .replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content>/gi, ' ')
    .replace(/\[Orca:[^\]]*\]/gi, ' ')
    .replace(/\[(?:Image|图片|Attachment|附件)\s*#?\d*[^\]]*\]/gi, ' ')
    .replace(/^群[:：]\s*[^:：\r\n]*?(?:[(（]oc_[a-z0-9]+[)）])?\s*[:：]\s*/i, '')
    .replace(/[(（]\s*oc_[a-z0-9]{6,}\s*[)）]/gi, ' ')
    .replace(/\boc_[a-z0-9]{6,}\b/gi, ' ')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/gi, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/file:\/\/\/\S+/gi, ' ')
    .replace(/(?:^|\s)(?:\/(?:Users|home|tmp|var|opt|etc|Applications|Volumes)\/\S+|~\/\S+|[A-Za-z]:\\\S+)/g, ' ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(?:^|\s)#{1,6}\s+/g, ' ')
    .replace(/[#>*`]+/g, ' ')
    .replace(LEADING_DECORATIVE_EMOJI_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const TEMPLATE_TITLE_PREFIX_RE =
  /^(?:子任务规格|任务规格|需求规格|任务目标|需求目标|开发任务|任务单|派单|工单|子任务|任务|规格|Subtask\s*Spec|Task\s*Spec|Sub-?task|Task|Specification|Spec|Requirement|Objective|Goal)(?:\s*[:：—–]\s*|\s+-\s+)/i

const SHORT_BRACKET_TAG_RE = /^(?:【[^】]{1,16}】|\[[^\]]{1,16}\])\s*/

function hasValidTemplateRemainder(text: string): boolean {
  const clean = text.trim()
  if (!clean) return false
  const effective = clean.replace(/[^\p{L}\p{N}]/gu, '')
  if (!effective || /^\d+$/.test(effective)) return false
  const hasCjk = /[぀-ヿ㐀-鿿가-힯]/u.test(effective)
  return hasCjk ? effective.length >= 2 : effective.length >= 3
}

/**
 * Display-layer stripping of mechanical template prefixes (`# `, `任务规格：`, `Task:`, short `【...】`, etc.).
 * Loops to peel nested prefixes and falls back to the original trimmed title if the remainder is empty or too short.
 */
export function stripTemplateTitlePrefixes(raw: string): string {
  const original = (raw || '').replace(/\s+/g, ' ').trim()
  if (!original) return ''
  let text = original
  for (let i = 0; i < 6; i += 1) {
    const prev = text
    text = text.replace(/^#{1,6}\s+/, '').trim()
    text = text.replace(SHORT_BRACKET_TAG_RE, '').trim()
    text = text.replace(TEMPLATE_TITLE_PREFIX_RE, '').trim()
    if (text === prev) break
  }
  return hasValidTemplateRemainder(text) ? text : original
}

const TOPIC_COLON_SUFFIX_RE =
  /(?:模式|方案|架构|系统|模块|策略|流程|功能|能力|规则|问题|接口|看板|插件|工具|服务|页面|组件|面板|脚本|框架|协议|引擎|机制|配置|设计|优化|改造|升级|修复|Skill|API|SDK|CLI)$/i

function stripLeadingTagsSkillsAndSender(raw: string): string {
  let text = (raw || '').trim()
  for (let i = 0; i < 6; i += 1) {
    const prev = text
    // Group prefix
    text = text.replace(/^群[:：]\s*[^:：\r\n]*?(?:[(（]oc_[a-z0-9]+[)）])?\s*[:：]\s*/i, '').trim()
    // Bracketed tags: `[评审]`, `[URGENT]`, `【通知】`
    text = text.replace(/^(?:\[[^\]]{1,24}\]|【[^】]{1,24}】)\s*/, '').trim()
    // Slash command / skill prefix: `/review `, `/brainstorming `
    text = text.replace(/^\/[A-Za-z0-9_:-]+(?:\s+|$)/, '').trim()
    // Sender prefix: `Alice: `, `UserName： ` (skip technical prefixes like `feat:` and Chinese topic headings like `纯净模式: ...`)
    const senderMatch = text.match(/^([A-Za-z一-鿿][A-Za-z0-9_一-鿿·.-]{0,15})\s*[:：]\s+(.+)$/)
    if (
      senderMatch &&
      !TECHNICAL_COLON_PREFIXES.has(senderMatch[1].toLowerCase()) &&
      !TOPIC_COLON_SUFFIX_RE.test(senderMatch[1])
    ) {
      text = senderMatch[2].trim()
    }
    if (text === prev) break
  }
  return text
}

const LEADING_GREETING_RE =
  /^(?:你好啊?|您好|哈喽|嗨|在吗|在么|好的|收到|hello|hi|hey)\s*[，,！!。.\s]+/i

const LEADING_COLLOQUIAL_RE =
  /^(?:我现在想要|我现在想|我现在要|我现在做|我现在|现在帮我|现在开始做|现在开始|现在做|现在|继续帮我|继续给我|麻烦你帮我|麻烦帮我|麻烦你|麻烦|请你帮我看一下|请你帮我看下|请你帮我看看|请你帮我|请帮我看一下|请帮我看下|请帮我看看|请帮我|请你|请问|请|你可以帮我|可以帮我|能否帮我|能不能帮我|你看能不能帮我|你看能不能|你能不能|你看|能不能|能否|帮我看一下|帮我看下|帮我看看|帮我做一下|帮我改一下|帮我|帮忙看一下|帮忙看下|帮忙|给我看看|给我做一下|给我|我想要|我想做|我想|我要做|我要|顺便帮我|顺便再|顺便|看一下|看下|看看|嗯嗯?|呃|额|那个|就是|然后|对了|其实|继续|再|先)\s*[，,：:、]?\s*/

function isPureFillerOrColloquial(raw: string): boolean {
  let text = (raw || '').trim()
  for (let i = 0; i < 8; i += 1) {
    const prev = text
    text = text.replace(LEADING_GREETING_RE, '').trim()
    text = text.replace(LEADING_COLLOQUIAL_RE, '').trim()
    text = text.replace(/^[\s"'`“”‘’()（）[\]【】<>《》.,!?，。！？：:；;~～\-—–]+|[\s"'`“”‘’()（）[\]【】<>《》.,!?，。！？：:；;~～\-—–]+$/g, '').trim()
    if (text === prev) break
  }
  if (!text) return true
  const lower = text.toLowerCase()
  return FILLER_STOPWORDS.has(lower) || CONFIRMATION_CONTINUATION_RE.test(lower)
}

function stripColloquialPrefixes(raw: string, botName?: string): string {
  let text = (raw || '').trim()
  for (let i = 0; i < 8; i += 1) {
    const prev = text
    let next = text
    next = next.replace(LEADING_GREETING_RE, '').trim()
    if (next === prev) next = next.replace(LEADING_COLLOQUIAL_RE, '').trim()
    if (next === prev) next = next.replace(/^\/[A-Za-z0-9_:-]+(?:\s+|$)/, '').trim()
    if (next === prev) next = next.replace(/^(?:\[[^\]]{1,24}\]|【[^】]{1,24}】)\s*/, '').trim()
    if (next === prev) break
    const trimmedNext = next.replace(/^[，,、：:；;。.\-—–\s]+|[，,、：:；;。.\s]+$/g, '').trim()
    if (!trimmedNext || isPureFillerOrColloquial(trimmedNext)) {
      text = trimmedNext
      continue
    }
    // Preserve short meaningful phrases (e.g. `现在做AI`, `现在做图`, `我想看书`) rather than hollowing them out.
    if (!isValidSummary(trimmedNext, botName)) {
      break
    }
    text = trimmedNext
  }
  return text.replace(/^[，,、：:；;。.\-—–\s]+|[，,、：:；;。.\s]+$/g, '').trim()
}

function applyUnifiedSummaryCleaning(raw: string, botName?: string): string {
  let seg = stripLeadingTagsSkillsAndSender(raw)
  seg = stripCommonInlineNoise(seg)
  seg = stripLeadingTagsSkillsAndSender(seg)
  seg = stripTemplateTitlePrefixes(seg)
  seg = stripColloquialPrefixes(seg, botName)
  return seg
}

export function cleanItemTitle(raw: string, botName?: string): string | null {
  const cleaned = stripCommonInlineNoise(raw)
    .replace(/^[「『"']|[」』"']$/g, '')
    .trim()
  return isValidSummary(cleaned, botName) ? cleaned : null
}

/** P2: Extract `[title](item:123)` link from `lastAssistantMessage` with zero extra CLI cost. */
export function extractItemLinkSummary(lastAssistantMessage: string, botName?: string): string | null {
  const msg = (lastAssistantMessage || '').trim()
  if (!msg) return null
  const re = /\[([^\]]{2,48})\]\(item:\d+\)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(msg)) !== null) {
    const cand = cleanItemTitle(m[1], botName)
    if (cand) return cand
  }
  return null
}

const OUTCOME_CUE_RE =
  /^(?:(?:好的|收到|明白|ok|done)[，,！!。\s]+)?(?:(?:本次|现|刚刚|目前|刚)\s*)?(?:(?:已经?|已为你|已帮你|已替你)\s*(?:完成(?:了对|对|了)?|将|把|修复(?:了)?|实现(?:了)?|更新(?:了)?|生成(?:了)?|整理(?:好|了)?|优化(?:了)?|重构(?:了)?|补充(?:了)?|添加(?:了)?|新增(?:了)?|升级(?:了)?|改造(?:了)?|调整(?:了)?|修改(?:了)?|微调(?:了)?|排查(?:了)?|定位(?:了)?|创建(?:了)?|编写(?:了)?|写好(?:了)?|解决(?:了)?|落地(?:了)?|清理(?:了)?|验证(?:了)?)|(?:完成了(?:对)?|修复了|实现了|更新了|生成了|整理了|优化了|重构了|补充了|添加了|新增了|升级了|改造了|调整了|修改了|微调了|排查了|定位了|创建了|编写了|解决了|清理了)|(?:completed|finished|fixed|implemented|updated|generated|refactored|upgraded|added|resolved)\b\s*[:：-]?)\s*/i

const TRAILING_OUTCOME_COURTESY_RE =
  /(?:[，,]\s*(?:请查收|请确认|请核对|请查看|请审阅|等你确认|等待确认|详见下文|详见下方|具体如下|如下).*$|(?:\s*如下\s*[:：]?)$)/

const GENERIC_OUTCOME_RE =
  /^(?:上述|以上|本次|该|这些|全部|所有|相关|对应|本轮)?(?:初稿|草稿|修改|改动|调整|优化|修复|更新|任务|内容|问题|需求|工作|步骤|检查|验证|处理|完毕|完成|好了|搞定|测试|重构|升级|改造|清理|部署|发布|汇报|总结|结果)$/

/**
 * Extracts a concise task outcome phrase from the opening sentence of `lastAssistantMessage`
 * when it begins with an explicit completion/action cue (`已完成`, `已修复`, `已将`, etc.).
 */
export function extractAssistantOutcomeSummary(lastAssistantMessage: string, botName?: string): string | null {
  const preStripped = (lastAssistantMessage || '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '\n')
    .replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content>/gi, '\n')
    .replace(/```[\s\S]*?```/g, '\n')
    .trim()
  if (!preStripped || isSystemOrHookNoise(preStripped)) return null

  const sentences = splitNaturalSentences(preStripped)
  const limit = Math.min(sentences.length, 2)
  for (let i = 0; i < limit; i += 1) {
    const rawLine = sentences[i].trim()
    if (!rawLine || /^\|?[-:\s|]+\|?$/.test(rawLine)) continue

    const unwrapped = stripCommonInlineNoise(
      rawLine.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s+|\d+\.\s+)/, '').trim()
    )
    if (!unwrapped || !OUTCOME_CUE_RE.test(unwrapped)) continue

    let phrase = unwrapped.replace(OUTCOME_CUE_RE, '').trim()
    phrase = phrase.replace(TRAILING_OUTCOME_COURTESY_RE, '').trim()
    phrase = stripTemplateTitlePrefixes(phrase)
    phrase = phrase.replace(/^[，,、：:；;。.\-—–\s]+|[，,、：:；;。.\-—–\s]+$/g, '').trim()
    if (!phrase) continue
    if (GENERIC_OUTCOME_RE.test(phrase)) continue
    if (isValidSummary(phrase, botName)) {
      return phrase
    }
  }
  return null
}

/** P3 helper: Clean a child worker's `taskTitle` / `title` / `activity.title`. */
export function cleanWorkerTaskTitle(raw: string, botName?: string): string | null {
  const trimmed = (raw || '').trim()
  if (!trimmed) return null
  const hadSpecPrefix = TEMPLATE_TITLE_PREFIX_RE.test(trimmed.replace(/^#{1,6}\s+/, '').replace(SHORT_BRACKET_TAG_RE, '').trim())
  const stripped = stripTemplateTitlePrefixes(trimmed)
  if (hadSpecPrefix) {
    const dashParts = stripped.split(/\s+[—–]\s+/)
    if (dashParts.length >= 2) {
      const afterDash = stripCommonInlineNoise(stripLeadingTagsSkillsAndSender(dashParts.slice(1).join(' — ')))
      if (isValidSummary(afterDash, botName)) return afterDash
    }
  }
  const cleaned = stripCommonInlineNoise(stripLeadingTagsSkillsAndSender(stripped))
  return isValidSummary(cleaned, botName) ? cleaned : null
}

/** Fallback chat-level `activity.title` cleaner, rejecting Home labels, bare bot name, and absolute paths. */
export function cleanActivityTitle(raw: string | undefined, botName?: string): string | null {
  const trimmed = (raw || '').trim()
  if (!trimmed) return null
  if (HOME_TITLE_SET.has(trimmed.toLowerCase())) return null
  if (botName && trimmed.toLowerCase() === botName.trim().toLowerCase()) return null
  if (isAbsolutePath(trimmed) || isSystemOrHookNoise(trimmed)) return null

  const cleaned = applyUnifiedSummaryCleaning(trimmed, botName)
  return isValidSummary(cleaned, botName) ? cleaned : null
}

function splitNaturalSentences(text: string): string[] {
  const out: string[] = []
  const lines = text.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    // Split on Chinese/English sentence terminators without breaking filenames like `panel.tsx` or `v1.2`.
    const parts = trimmed.split(/(?:[。！？!?；;]+|\.(?=\s|$))/)
    for (const part of parts) {
      const p = part.trim()
      if (p) out.push(p)
    }
  }
  return out
}

/** P5: Rule-based cleaning of `prompt` or `inbox.subject` for inter-agent handoffs/questions. */
export function cleanPromptOrSubject(
  raw: string | undefined,
  botName?: string,
  options?: { mailType?: string; inboxSubject?: string }
): string | null {
  const input = (raw || '').trim()
  const envelopeMatch = input.match(/^─{2,}\s*From:\s*.+?\s*\(([a-zA-Z0-9_-]+)\)\s*─{2,}/)
  const effectiveMailType = (options?.mailType || envelopeMatch?.[1] || '').trim().toLowerCase()

  if (effectiveMailType || envelopeMatch) {
    if (!ACTIVE_MAIL_SUMMARY_TYPES.has(effectiveMailType)) {
      return null
    }
    if (options?.inboxSubject) {
      const subj = cleanPlainPromptText(options.inboxSubject, botName)
      if (subj) return subj
    }
    const withoutEnvelope = input.replace(/^─{2,}\s*From:[^\r\n]*(\r?\n)?/, '').trim()
    if (!withoutEnvelope) return null
    return cleanPlainPromptText(withoutEnvelope, botName)
  }

  if (!input) {
    return options?.inboxSubject ? cleanPlainPromptText(options.inboxSubject, botName) : null
  }
  if (isSystemOrHookNoise(input)) {
    // Allow if there is real content after stripping `[Orca: ...]`
    if (/^\[Orca:/i.test(input)) {
      const rest = input.replace(/^\[Orca:[^\]]*\]\s*/i, '').trim()
      if (!rest) return null
      return cleanPlainPromptText(rest, botName)
    }
    return null
  }
  return cleanPlainPromptText(input, botName)
}

function cleanPlainPromptText(raw: string, botName?: string): string | null {
  const preStripped = (raw || '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '\n')
    .replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content>/gi, '\n')
    .trim()
  if (!preStripped || isSystemOrHookNoise(preStripped)) return null

  const sentences = splitNaturalSentences(preStripped)
  const limit = Math.min(sentences.length, 4)
  for (let i = 0; i < limit; i += 1) {
    const seg = applyUnifiedSummaryCleaning(sentences[i], botName)
    if (isValidSummary(seg, botName)) {
      return seg
    }
  }
  return null
}

function itemStatusRank(status: string | null | undefined): number {
  const s = (status || '').trim().toLowerCase()
  if (s === 'in_progress') return 4
  if (s === 'needs_you') return 3
  if (s === 'waiting') return 2
  if (s === 'planned') return 1
  return 0
}

function itemTimestamp(item: RawBotItem): number {
  return item.lastActivityAt ?? item.updatedAt ?? item.createdAt ?? 0
}

/** P1: Pick best matching active Bot Item title for this session. */
function resolveP1ItemSummary(
  items: readonly RawBotItem[] | undefined,
  sessionId: string,
  childDispatchIds: ReadonlySet<string> | undefined,
  isSoleOrHomeBotSession: boolean | undefined,
  botName: string
): string | null {
  if (!items || items.length === 0) return null
  const sid = bareId(sessionId)

  const candidates: { item: RawBotItem; tier: number }[] = []
  for (const item of items) {
    const status = (item.status || '').trim().toLowerCase()
    if (status && CLOSED_ITEM_STATUSES.has(status)) continue
    const chatId = bareId(item.chat?.id)
    if (chatId && chatId === sid) {
      candidates.push({ item, tier: 3 })
      continue
    }
    if (childDispatchIds && childDispatchIds.size > 0 && item.links && item.links.length > 0) {
      const matchedLink = item.links.some((link) => {
        if ((link.kind || '').toLowerCase() !== 'dispatch') return false
        const ref = bareId(link.ref)
        return Boolean(ref && childDispatchIds.has(ref))
      })
      if (matchedLink) {
        candidates.push({ item, tier: 2 })
        continue
      }
    }
    if (!chatId && isSoleOrHomeBotSession) {
      candidates.push({ item, tier: 1 })
    }
  }

  candidates.sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier
    const rankDiff = itemStatusRank(b.item.status) - itemStatusRank(a.item.status)
    if (rankDiff !== 0) return rankDiff
    const tsDiff = itemTimestamp(b.item) - itemTimestamp(a.item)
    if (tsDiff !== 0) return tsDiff
    return (b.item.number ?? 0) - (a.item.number ?? 0)
  })

  for (const cand of candidates) {
    const cleaned = cleanItemTitle(cand.item.title || '', botName)
    if (cleaned) return cleaned
  }
  return null
}

/** P3: Extract summary from active child worker(s) or shared Run objective with stable ordering. */
function resolveP3ChildOrRunSummary(
  activeChildren: readonly SummaryChildInput[] | undefined,
  runObjectives: ReadonlyMap<string, string> | undefined,
  botName: string
): string | null {
  if (!activeChildren || activeChildren.length === 0) return null

  const extractChildSummary = (child: SummaryChildInput): string | null => {
    const candidates = [child.psTaskTitle, child.title, child.activityTitle]
    for (const raw of candidates) {
      if (!raw) continue
      const cleaned = cleanWorkerTaskTitle(raw, botName)
      if (cleaned) return cleaned
    }
    if (runObjectives && child.runIds) {
      for (const rid of child.runIds) {
        const obj = runObjectives.get(rid.toLowerCase())
        if (obj) {
          const cleaned = cleanWorkerTaskTitle(obj, botName)
          if (cleaned) return cleaned
        }
      }
    }
    return null
  }

  if (activeChildren.length === 1) {
    return extractChildSummary(activeChildren[0])
  }

  // Multiple active children: if all share a single runId with a valid objective, prefer run.objective.
  if (runObjectives && runObjectives.size > 0) {
    const sharedRunIds = new Set<string>()
    let allHaveRun = true
    for (const c of activeChildren) {
      if (!c.runIds || c.runIds.length === 0) {
        allHaveRun = false
        break
      }
      for (const rid of c.runIds) sharedRunIds.add(rid.toLowerCase())
    }
    if (allHaveRun && sharedRunIds.size === 1) {
      const onlyRunId = [...sharedRunIds][0]
      const obj = runObjectives.get(onlyRunId)
      if (obj) {
        const cleaned = cleanWorkerTaskTitle(obj, botName)
        if (cleaned) return cleaned
      }
    }
  }

  // Stable sort (earliest stateStartedAt first, tie-break by id) to eliminate poll-to-poll jitter.
  const stableSorted = [...activeChildren].sort((a, b) => {
    const sa = a.stateStartedAt && a.stateStartedAt > 0 ? a.stateStartedAt : Number.MAX_SAFE_INTEGER
    const sb = b.stateStartedAt && b.stateStartedAt > 0 ? b.stateStartedAt : Number.MAX_SAFE_INTEGER
    if (sa !== sb) return sa - sb
    return a.id.localeCompare(b.id)
  })

  for (const child of stableSorted) {
    const primary = extractChildSummary(child)
    if (primary) {
      return `${primary}等${activeChildren.length}项`
    }
  }
  return null
}

const BANNED_SUMMARY_PUNCT_RE = /[，,：:；;。！!？?"'“”‘’「」『』《》<>（）()【】\[\]{}…—–~～·•]/g

const GENERIC_LEAD_CLAUSE_RE =
  /^(?:需求|目标|背景|问题|目前|当前|现在|首先|另外|此外|关于|这次|本次|本轮|这里|如下|说明|备注|注意|提示|总结|结论)$/

const LEADING_FILLER_LEADIN_RE = /^(?:继续|帮我|正式|开始|完成|针对|关于|对|将|把)\s*/

const DOUBLE_LEADING_VERB_RE =
  /^(?:评估|排查|分析|调研|梳理|定位|诊断|核查|检查|审查|审视|确认|设计|规划|汇总|收集|阅读|查看|理解|讨论|研究|对比|测试|验证|补充|完善)\s*(?:并|且|并且|和|与|及|后|再)\s*(改造|优化|修复|升级|重构|调整|微调|开发|实现|新增|增加|补充|设计|整理|生成|清理|迁移|发布|测试|验证|排查|调研|汇总|更新|完善|构建|部署|配置|接入|集成|拆分|合并|精调)\s*/

const SINGLE_LEADING_VERB_RE =
  /^(正式支持|评估|改造|优化|修复|升级|重构|调整|微调|修改|改动|开发|实现|新增|增加|添加|补充|排查|定位|诊断|分析|调研|设计|规划|梳理|整理|汇总|生成|编写|撰写|制作|创建|新建|搭建|构建|部署|发布|迁移|清理|删除|移除|精调|完善|核查|检查|巡检|验证|测试|审查|评审|对比|比较|接入|集成|支持|推进|跟进|处理|解决|修正|落地|执行|运行|启动)\s*/

const SELF_SUFFICIENT_TAIL_RE =
  /(?:摘要|方案|规划|报告|文档|说明|清单|指引|手册|日志|单测|测试|脚本|工具|看板|面板|视图|界面|原型|分镜|大纲|文案|标题|模板|规范|标准|策略|架构|机制|流程|设计|优化|改造|修复|升级|重构|排查|调研|发布|迁移|清理|开发|调整|整理|汇总|巡检|验证|评估|对比|分析|审查|评审|复盘|演练|压测|接入|集成|部署|构建|配置|精调|完善|拆分|合并)$/

const MIDDLE_VERB_BRIDGE_RE =
  /^(.{2,}?)(?:标题|文案|名称|字段|内容|页面|界面|逻辑|代码)?(?:增加|新增|添加|补充|加上|加入|引入|提供|展示|显示|改为|改成|变为|转为|替换为|实现|支持)(?:任务|功能|能力|特性|效果|信息)?(摘要|方案|规划|报告|提示|徽章|标识|图标|说明|文档|单测|测试|样式|布局|逻辑|规则|策略|配置|接口|列表|视图|卡片|按钮|筛选|排序|缓存|性能|宽度|层级|切换|报表|模式)$/

const TOOL_DETAIL_ACTION_RE =
  /^(.+?(?:Skill|插件|工具|看板|系统|服务|模块|引擎|组件|接口|页面|脚本|框架|链路|流水线|网关))\s+(.+?)(升级|优化|改造|修复|重构|开发|设计|发布|迁移|清理|排查|调研|测试|调整|整理|汇总|巡检)$/i

const REDUNDANT_MODIFIER_RE =
  /(?:简短|简单|详细|完整|具体|相关|对应|所有|全部|各种|一些|一下|一个|一种|本次|本轮|当前|现有|原有|全新)的?/g

const WEAK_TRAILING_NOUN_RE = /(?:的)?(?:问题|原因|情况|现象|工作|事项|内容|差异)$/

function normalizeActionNoun(verb: string): string | null {
  switch (verb) {
    case '改造':
    case '优化':
    case '修复':
    case '升级':
    case '重构':
    case '调整':
    case '开发':
    case '设计':
    case '整理':
    case '清理':
    case '迁移':
    case '发布':
    case '测试':
    case '排查':
    case '调研':
    case '汇总':
    case '更新':
    case '部署':
    case '接入':
    case '集成':
    case '精调':
    case '巡检':
    case '对比':
      return verb
    case '微调':
    case '修改':
    case '改动':
      return '优化'
    case '定位':
    case '诊断':
      return '排查'
    case '解决':
    case '修正':
      return '修复'
    case '正式支持':
    case '支持':
    case '新增':
    case '增加':
    case '添加':
    case '补充':
    case '完善':
      return '优化'
    default:
      return null
  }
}

function captureRestClauseAction(restText: string): string | null {
  const t = restText.trim()
  if (!t) return null
  if (/^(?:正式)?(?:支持|新增|增加|添加|补充|优化|改进|提升|增强|完善)/.test(t)) return '优化'
  if (/^升级/.test(t)) return '升级'
  if (/^(?:改造|重构|改写)/.test(t)) return '改造'
  if (/^(?:修复|解决|修正)/.test(t)) return '修复'
  if (/^(?:排查|定位|诊断)/.test(t)) return '排查'
  if (/^(?:设计|规划)/.test(t)) return '设计'
  if (/^(?:开发|实现)/.test(t)) return '开发'
  if (/^迁移/.test(t)) return '迁移'
  if (/^清理/.test(t)) return '清理'
  if (/^(?:测试|验证)/.test(t)) return '测试'
  return null
}

function hasEffectiveChars(text: string): boolean {
  const eff = text.replace(/[^\p{L}\p{N}]/gu, '')
  if (!eff || /^\d+$/.test(eff)) return false
  return /[぀-ヿ㐀-鿿가-힯]/u.test(eff) ? eff.length >= 2 : eff.length >= 3
}

/** Strips all commas, colons, semicolons, sentence periods, enum commas, quotes, brackets, and ellipses. */
export function sanitizeSummaryPunctuation(raw: string): string {
  return (raw || '')
    .replace(/\.{2,}/g, ' ')
    .replace(/([㐀-鿿])、([㐀-鿿])/gu, '$1$2')
    .replace(/、/g, ' ')
    .replace(BANNED_SUMMARY_PUNCT_RE, ' ')
    // Strip standalone ASCII periods not inside version numbers/filenames like `v1.3` or `auth.ts`
    .replace(/(?<![A-Za-z0-9])\.(?![A-Za-z0-9])|(?<![A-Za-z0-9])\.|\.(?![A-Za-z0-9])/g, ' ')
    // Strip standalone hyphens not inside hyphenated identifiers like `review-board`
    .replace(/(?<![A-Za-z0-9])-|-(?![A-Za-z0-9])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function compressHyphenatedSlug(text: string, maxUnits: number): string {
  let out = text
  if (displayWidth(out) <= maxUnits) return out

  // Drop short 2-4 char leading namespace prefix on 3+ segment slugs (e.g. `acme-review-board 父层摘要` -> `review-board 父层摘要`)
  const nsMatch = out.match(/^([a-z]{2,4})-([a-z0-9]+-[a-z0-9-]+)(\s+.*)$/i)
  if (nsMatch) {
    const candidate = `${nsMatch[2]}${nsMatch[3]}`.trim()
    if (hasEffectiveChars(candidate)) out = candidate
  }
  if (displayWidth(out) <= maxUnits) return out

  // Drop generic trailing type segment on 2-segment slugs only when still over budget
  const suffixMatch = out.match(
    /^([a-z0-9]{4,})-(?:video|pipeline|app|cli|bot|web|api|ui|kit|lib|sdk|mcp|dev|ops|service|server|client|plugin|tool|board)(\s+.*)$/i
  )
  if (suffixMatch) {
    const candidate = `${suffixMatch[1]}${suffixMatch[2]}`.trim()
    if (hasEffectiveChars(candidate)) out = candidate
  }
  return out
}

/**
 * Converts a cleaned task sentence into an ultra-compact Chinese/mixed noun phrase:
 * - Strips verbose leading verbs/double-verb clichés and relocates core 2-char action noun to the tail when natural (no duplicates)
 * - Converges at clause punctuation (`：`, `:`, `，`, `,`, `；`, `;`, `。`, parens, dashes) to keep only the core topic
 * - Compresses redundant middle verbs & modifiers (`父层级标题增加简短任务摘要` -> `父层摘要`)
 * - Guarantees zero messy punctuation and zero ellipsis (`…` / `...`) within `maxUnits`
 */
export function compactToNounPhrase(raw: string, maxUnits = DEFAULT_SUMMARY_MAX_UNITS): string {
  const original = (raw || '').replace(/\s+/g, ' ').trim()
  if (!original || maxUnits <= 0) return ''

  // Preserve trailing `等N项` multi-child count suffix cleanly
  const multiMatch = original.match(/^(.*?)\s*(等\d+项)$/)
  if (multiMatch && multiMatch[1].trim()) {
    const suffix = multiMatch[2]
    const innerBudget = Math.max(8, maxUnits - displayWidth(suffix))
    const inner = compactToNounPhrase(multiMatch[1].trim(), innerBudget)
    if (inner) return `${inner}${suffix}`
  }

  // 1. Drop parenthetical explanations when content remains outside
  const withoutParens = original.replace(/（[^）]*）|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()
  let working = hasEffectiveChars(withoutParens) ? withoutParens : original

  // 2. Converge on primary clause boundary (`：`, `:`, `，`, `,`, `；`, `;`, `。`, `！`, `？`, `—`, `–`, ` - `)
  const clauses = working
    .split(/(?:[：，,；;。！？!?—–]+|\s+-\s+|(?<![\d]):(?!\/\/|\d))/)
    .map((c) => c.trim())
    .filter(Boolean)

  let chosenIdx = 0
  while (
    chosenIdx + 1 < clauses.length &&
    (GENERIC_LEAD_CLAUSE_RE.test(clauses[chosenIdx]) || !hasEffectiveChars(clauses[chosenIdx]))
  ) {
    chosenIdx += 1
  }
  let subject = clauses[chosenIdx] ?? working
  const restClauses = clauses.slice(chosenIdx + 1).join(' ').trim()
  const restAction = captureRestClauseAction(restClauses)

  // 3. Strip filler lead-ins, then strip at most one leading double-verb cliché or single action verb
  //    (never loop past the first real action verb so object nouns like `构建缓慢` keep `构建`).
  let leadingAction: string | null = null
  for (let i = 0; i < 3; i += 1) {
    const filler = subject.match(LEADING_FILLER_LEADIN_RE)
    if (!filler) break
    const remainder = subject.slice(filler[0].length).trim()
    if (!hasEffectiveChars(remainder)) break
    subject = remainder
  }
  const dbl = subject.match(DOUBLE_LEADING_VERB_RE)
  if (dbl) {
    const remainder = subject.slice(dbl[0].length).trim()
    if (hasEffectiveChars(remainder)) {
      leadingAction = normalizeActionNoun(dbl[1])
      subject = remainder
    }
  } else {
    const sgl = subject.match(SINGLE_LEADING_VERB_RE)
    if (sgl) {
      const remainder = subject.slice(sgl[0].length).trim()
      if (hasEffectiveChars(remainder)) {
        leadingAction = normalizeActionNoun(sgl[1])
        subject = remainder
      }
    }
  }

  const capturedAction = leadingAction ?? restAction

  // 4. General Chinese noun-phrase compression
  subject = subject.replace(/父层级/g, '父层').replace(/子层级/g, '子层')

  const hasCjk = /[㐀-鿿]/u.test(subject)
  if (hasCjk && displayWidth(subject) > 10) {
    const trimmedMods = subject.replace(REDUNDANT_MODIFIER_RE, '').replace(/\s+/g, ' ').trim()
    if (hasEffectiveChars(trimmedMods)) subject = trimmedMods
  }

  const bridge = subject.match(MIDDLE_VERB_BRIDGE_RE)
  if (bridge) {
    const target = bridge[1].trim()
    const head = bridge[2].trim()
    const joiner = /[A-Za-z0-9]$/.test(target) ? ' ' : ''
    const merged = `${target}${joiner}${head}`
    if (hasEffectiveChars(merged)) subject = merged
  }

  subject = subject.replace(/[的了]+$/u, '').trim()
  if (capturedAction) {
    const withoutWeak = subject.replace(WEAK_TRAILING_NOUN_RE, '').trim()
    if (hasEffectiveChars(withoutWeak)) subject = withoutWeak
  }

  // 5. Structural compression for long clauses
  if (displayWidth(subject) > maxUnits) {
    const dropBing = subject
      .replace(/并(?:验证|测试|输出|生成|补齐|补充|清理|更新|同步|检查|确认|支持|实现|优化|改造|修复|推进|完善).+$/, '')
      .trim()
    if (hasEffectiveChars(dropBing)) subject = dropBing
  }

  if (displayWidth(subject) > maxUnits) {
    const toolMatch = subject.match(TOOL_DETAIL_ACTION_RE)
    if (toolMatch) {
      const compactTool = `${toolMatch[1].trim()}${toolMatch[3].trim()}`
      if (hasEffectiveChars(compactTool)) subject = compactTool
    }
  }

  if (displayWidth(subject) > maxUnits) {
    const conjMatch = subject.match(/^(.{4,}?)(?:与|及|和)(.{2,})$/)
    if (conjMatch && displayWidth(conjMatch[1].trim()) >= 8) {
      subject = conjMatch[1].trim()
    }
  }

  // 6. Append captured 2-char action noun when natural and non-duplicative
  const sanitizedBase = sanitizeSummaryPunctuation(subject)
  if (sanitizedBase) subject = sanitizedBase

  const eligibleForActionTail =
    Boolean(capturedAction) &&
    (/[㐀-鿿]/u.test(subject) || /\bSkill$/i.test(subject)) &&
    !SELF_SUFFICIENT_TAIL_RE.test(subject)

  if (eligibleForActionTail && capturedAction) {
    const combined = `${subject}${capturedAction}`
    if (displayWidth(combined) <= maxUnits) {
      subject = combined
    } else {
      const slugCompressed = compressHyphenatedSlug(combined, maxUnits)
      if (displayWidth(slugCompressed) <= maxUnits) {
        subject = slugCompressed
      } else {
        const prefixBudget = maxUnits - displayWidth(capturedAction)
        if (prefixBudget >= 6) {
          const cutPrefix = sliceByDisplayWidth(subject, prefixBudget)
          if (cutPrefix && !SELF_SUFFICIENT_TAIL_RE.test(cutPrefix)) {
            subject = `${cutPrefix}${capturedAction}`
          }
        }
      }
    }
  }

  // 7. Slug compression & clean zero-ellipsis boundary truncation
  subject = compressHyphenatedSlug(subject, maxUnits)
  subject = sanitizeSummaryPunctuation(subject)
  const finalOut = truncateByDisplayWidth(subject, maxUnits)
  if (finalOut) return finalOut
  return truncateByDisplayWidth(sanitizeSummaryPunctuation(original), maxUnits)
}

/** Resolves the 5-level pure-local task summary for a bare Bot session. */
export function resolveBotTaskSummary(input: BotSummaryInput): ResolvedBotSummary | null {
  const maxUnits = input.maxSummaryUnits ?? DEFAULT_SUMMARY_MAX_UNITS
  const wrap = (full: string, source: ResolvedBotSummary['source']): ResolvedBotSummary => {
    const summaryFull = truncateByDisplayWidth(full, 120)
    const summary = compactToNounPhrase(summaryFull, maxUnits)
    return { summary, summaryFull, source }
  }

  // P1: Active Bot Item title
  const p1 = resolveP1ItemSummary(
    input.botItems,
    input.sessionId,
    input.childDispatchIds,
    input.isSoleOrHomeBotSession,
    input.botName
  )
  if (p1) return wrap(p1, 'p1')

  // P2: Markdown `[title](item:N)` in lastAssistantMessage
  const p2 = extractItemLinkSummary(input.lastAssistantMessage, input.botName)
  if (p2) return wrap(p2, 'p2')

  // P3: Active child worker taskTitle / shared Run objective
  const p3 = resolveP3ChildOrRunSummary(input.activeChildren, input.runObjectives, input.botName)
  if (p3) return wrap(p3, 'p3')

  // P4: Current-turn summary (beats stale chat-level `activity.title` on multi-turn reused chats).
  // - In `review` / `done` (or unspecified phase): prefer explicit outcome sentence from `lastAssistantMessage`, then cleaned `prompt` / `inbox.subject`.
  // - In `working`: prefer cleaned current-turn `prompt` / `inbox.subject` only (never read previous-turn `lastAssistantMessage`).
  if (input.phase !== 'working') {
    const p4Outcome = extractAssistantOutcomeSummary(input.lastAssistantMessage, input.botName)
    if (p4Outcome) return wrap(p4Outcome, 'p4')
  }

  const p4Prompt = cleanPromptOrSubject(input.prompt, input.botName, {
    mailType: input.promptMailType,
    inboxSubject: input.inboxSubject
  })
  if (p4Prompt) return wrap(p4Prompt, 'p4')

  // P5: Non-Home `activity.title` fallback (when current-turn prompt is a short continuation/filler or noise)
  const p5 = cleanActivityTitle(input.activityTitle, input.botName)
  if (p5) return wrap(p5, 'p5')

  return null
}

/**
 * Formats `<title> - <summary>` when a summary is present, or `<title>` without `-` when absent.
 * In display mode (`!options?.full`), strips mechanical template prefixes from non-summary titles
 * without mutating `target.title`; in `full` mode, preserves the complete original title for tooltips.
 */
export function formatDisplayTitle(
  target: { title: string; taskSummary?: string; taskSummaryFull?: string },
  options?: { full?: boolean; maxSummaryUnits?: number }
): string {
  const rawBaseTitle = (target.title || '').trim()
  const rawSummary = options?.full ? (target.taskSummaryFull || target.taskSummary || '') : (target.taskSummary || '')
  const cleanSummary = rawSummary.trim()
  if (!cleanSummary) {
    return options?.full ? rawBaseTitle : stripTemplateTitlePrefixes(rawBaseTitle)
  }
  const finalSummary =
    !options?.full && options?.maxSummaryUnits
      ? displayWidth(cleanSummary) > options.maxSummaryUnits
        ? compactToNounPhrase(cleanSummary, options.maxSummaryUnits)
        : truncateByDisplayWidth(cleanSummary, options.maxSummaryUnits)
      : cleanSummary
  if (!finalSummary) {
    return options?.full ? rawBaseTitle : stripTemplateTitlePrefixes(rawBaseTitle)
  }
  return `${rawBaseTitle} - ${finalSummary}`
}

// ---------------------------------------------------------------------------
// On-demand `bot item list` 45s TTL cache & per-poll concurrency budget planner
// ---------------------------------------------------------------------------

interface CachedBotItems {
  items: RawBotItem[]
  fetchedAt: number
  sessionFingerprint: string
}

export class BotItemCache {
  private readonly entries = new Map<string, CachedBotItems>()
  readonly ttlMs: number
  readonly maxFetchesPerPoll: number

  constructor(ttlMs = BOT_ITEM_CACHE_TTL_MS, maxFetchesPerPoll = MAX_BOT_ITEM_FETCHES_PER_POLL) {
    this.ttlMs = ttlMs
    this.maxFetchesPerPoll = maxFetchesPerPoll
  }

  private key(botName: string): string {
    return botName.trim().toLowerCase()
  }

  isFresh(botName: string, sessionFingerprint: string, nowMs: number, bypassCache = false): boolean {
    if (bypassCache) return false
    const entry = this.entries.get(this.key(botName))
    if (!entry) return false
    if (nowMs - entry.fetchedAt >= this.ttlMs) return false
    return entry.sessionFingerprint === sessionFingerprint
  }

  isTtlFresh(botName: string, nowMs: number, bypassCache = false): boolean {
    if (bypassCache) return false
    const entry = this.entries.get(this.key(botName))
    if (!entry) return false
    return nowMs - entry.fetchedAt < this.ttlMs
  }

  get(botName: string): readonly RawBotItem[] | undefined {
    return this.entries.get(this.key(botName))?.items
  }

  set(botName: string, items: readonly RawBotItem[], sessionFingerprint: string, nowMs: number): void {
    this.entries.set(this.key(botName), {
      items: [...items],
      fetchedAt: nowMs,
      sessionFingerprint
    })
  }

  /** Immediately drops cache entries for bots that are no longer active or have closed. */
  pruneInactive(activeBotKeys: ReadonlySet<string>): void {
    for (const key of this.entries.keys()) {
      if (!activeBotKeys.has(key)) {
        this.entries.delete(key)
      }
    }
  }

  toReadonlyMap(): ReadonlyMap<string, readonly RawBotItem[]> {
    const map = new Map<string, readonly RawBotItem[]>()
    for (const [k, v] of this.entries.entries()) {
      map.set(k, v.items)
    }
    return map
  }
}

export interface SelectBotFetchSession {
  id: string
  title: string
  botName?: string
  rawState: 'working' | 'blocked' | 'waiting' | 'done'
  activeChildCount?: number
  lastAssistantMessage: string
  updatedAt: number
}

export function buildBotSessionFingerprint(sessions: readonly SelectBotFetchSession[], botName: string): string {
  const key = botName.trim().toLowerCase()
  return sessions
    .filter((s) => (s.botName || '').trim().toLowerCase() === key)
    .map((s) => `${bareId(s.id)}:${s.updatedAt}`)
    .sort()
    .join('|')
}

export function isSessionActiveForItemFetch(
  s: SelectBotFetchSession,
  activeSessionIds?: ReadonlySet<string>
): boolean {
  if (s.rawState === 'working' || s.rawState === 'blocked' || s.rawState === 'waiting') return true
  if ((s.activeChildCount ?? 0) > 0) return true
  if (activeSessionIds && (activeSessionIds.has(s.id) || activeSessionIds.has(bareId(s.id)))) return true
  return false
}

export function selectBotsToFetch(params: {
  sessions: readonly SelectBotFetchSession[]
  activeSessionIds?: ReadonlySet<string>
  cache: BotItemCache
  nowMs: number
  bypassCache?: boolean
  alreadyFetchedCount?: number
  skipBots?: ReadonlySet<string>
}): string[] {
  const {
    sessions,
    activeSessionIds,
    cache,
    nowMs,
    bypassCache = false,
    alreadyFetchedCount = 0,
    skipBots
  } = params

  const remainingSlots = Math.max(0, cache.maxFetchesPerPoll - alreadyFetchedCount)
  if (remainingSlots === 0) return []

  const selected: string[] = []
  const seenKeys = new Set<string>()

  for (const s of sessions) {
    if (selected.length >= remainingSlots) break
    if (!s.botName || !isBareBotTitle(s.title, s.botName)) continue
    if (!isSessionActiveForItemFetch(s, activeSessionIds)) continue
    // Skip CLI call when P2 already extracted a valid item link from lastAssistantMessage.
    if (extractItemLinkSummary(s.lastAssistantMessage, s.botName)) continue

    const botKey = s.botName.trim().toLowerCase()
    if (seenKeys.has(botKey) || skipBots?.has(botKey)) continue

    const fp = buildBotSessionFingerprint(sessions, s.botName)
    if (cache.isFresh(s.botName, fp, nowMs, bypassCache)) continue

    seenKeys.add(botKey)
    selected.push(s.botName)
  }

  return selected
}
