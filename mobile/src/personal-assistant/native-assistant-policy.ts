import { safeRoutingStats } from './routing-memory'
import type { BotItem, BotItemStatus } from '../../../src/shared/bots/bot-items'

export type AssistantPermission = 'suggest' | 'confirm' | 'pause' | 'cancel' | 'clarify'

/** The model remains the decision surface. This wrapper asks the native chat to reason only over
 * the evidence passed by the host and to keep a suggestion separate from execution. */
export function nativeAssistantDraft(text: string, evidence = '', requestId?: string): string {
  const clean = text.trim()
  const goal = clean.length > 0 ? clean : '先读取我近期获准的工作事项，给我一条有依据的下一步建议。'
  const intent = explicitPermissionFromText(goal)
  const mode =
    intent === 'confirm'
      ? '这是一次明确委托。先回显目标、范围和依据，确认没有暂停或过期冲突后再执行一件事。'
      : '这是询问或含糊表达。只给一条建议和依据，不创建事项、不派工、不修改文件，等待我明确确认。'
  return [
    '你是我的统一个人助理。使用真实 Orca 主聊天模型理解我的自然语言，不要要求我选择 Bot 或模型。',
    mode,
    '只使用下面这次手机提交和允许的近期事项摘要，不要读取私聊、整份资料、历史对话或个人记忆。',
    '临时改口只影响当前目标，不写入长期偏好。暂停、取消、模型不可用、权限或成本不足时明确说明并停止。',
    '只返回一个 JSON 计划，不加 Markdown 或解释。JSON 必须有 goal、rationale、references、candidate_bot、model、expected_calls、expected_cost、side_effects、requires_confirmation 字段。references 只能引用下方事项，requires_confirmation 必须为 true。',
    '手机端会校验 JSON 后才允许执行。请区分事实、建议、需要我决定的冲突和未知缺口，并在执行时回报模型、步骤、状态和成果依据。',
    requestId ? 'JSON 还必须有 request_id 字段，值为 ' + requestId : '',
    evidence ? '\n本次允许的近期事项摘要：\n' + evidence : '',
    '\n我的话：' + goal
  ].join('\n')
}

export type AssistantTurn = {
  permission: AssistantPermission
  executionAllowed: boolean
  draft: string
}

/** Build a single safe turn before opening the existing Orca chat. No host write happens here. */
export function prepareAssistantTurn(
  text: string,
  evidence = '',
  requestId?: string
): AssistantTurn {
  const permission = explicitPermissionFromText(text)
  return {
    permission,
    executionAllowed: permission === 'confirm',
    draft: nativeAssistantDraft(text, evidence, requestId)
  }
}

/** This conservative gate only recognizes an explicit approval. All other language remains advice. */
export function explicitPermissionFromText(text: string): AssistantPermission {
  const value = text.trim()
  if (/^(暂停|停一下|停止|先停|别做)/.test(value)) {
    return 'pause'
  }
  if (/^(撤回|取消|算了|不用了)/.test(value)) {
    return 'cancel'
  }
  if (
    /^(就这个([，, ]*(执行|照刚才的来))?|照此办|按这个做|交给你|直接做|开始执行)[。！!]*$/.test(
      value
    )
  ) {
    return 'confirm'
  }
  if (/[?？]|建议|推荐|先看看|先说/.test(value)) {
    return 'suggest'
  }
  return 'clarify'
}

/** Backward-compatible alias used by the first native screen. */
export const permissionFromText = explicitPermissionFromText

const runnableStatuses = new Set<BotItemStatus>(['planned'])

export function isPausedOrClosed(
  item: Pick<BotItem, 'status' | 'snoozedUntil'>,
  now = Date.now()
): boolean {
  return (
    item.status === 'waiting' ||
    item.status === 'canceled' ||
    item.status === 'done' ||
    (item.snoozedUntil !== null && item.snoozedUntil > now)
  )
}

/** Paused, closed, and snoozed items are visible only as exclusions, never execution candidates. */
export function executableItems(items: readonly BotItem[], now = Date.now()): BotItem[] {
  return items.filter((item) => runnableStatuses.has(item.status) && !isPausedOrClosed(item, now))
}

export { availableWork } from '../../../src/shared/bots/assistant-work'

export type AssistantEvidence = {
  title: string
  status: BotItemStatus
  snoozedUntil: number | null
  updatedAt: number
  uid: string
  number: number
}

export function allowedEvidence(items: readonly BotItem[], now = Date.now()): AssistantEvidence[] {
  return items
    .filter((item) => !isPausedOrClosed(item, now))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 5)
    .map((item) => ({
      title: item.title.slice(0, 160),
      status: item.status,
      snoozedUntil: item.snoozedUntil,
      updatedAt: item.updatedAt,
      uid: item.uid,
      number: item.number
    }))
}

export function evidenceText(items: readonly BotItem[], now = Date.now()): string {
  const rows = allowedEvidence(items, now)
  if (rows.length === 0) {
    return '没有可用的近期开放事项。暂停、关闭或过期事项已排除。'
  }
  return rows
    .map(
      (item) =>
        '- #' +
        item.number +
        ' ' +
        item.title +
        '（状态 ' +
        item.status +
        '，更新时间 ' +
        new Date(item.updatedAt).toISOString() +
        '）'
    )
    .join('\n')
}

export type RoutingStat = {
  project: string
  category: string
  botId: string
  successes: number
  failures: number
  reworks: number
  lastUsed: number
  requests?: string[]
}

export type PortableMemory = {
  version: 2
  source: { kind: 'orca-personal-memory'; label: string }
  confirmed_preferences: Record<string, string>
  temporary_instruction: string | null
  project_context: Record<string, string>
  feedback: string[]
  routing_stats?: RoutingStat[]
}

export type PortableMemoryInput = {
  confirmed_preferences: Record<string, string>
  temporary_instruction?: string | null
  project_context?: Record<string, string>
  feedback?: string[]
  routing_stats?: RoutingStat[]
}

const confirmedLabel = 'user-confirmed'
export const emptyPortableMemory = (): PortableMemory => ({
  version: 2,
  source: { kind: 'orca-personal-memory', label: confirmedLabel },
  confirmed_preferences: {},
  temporary_instruction: null,
  project_context: {},
  feedback: []
})

function safeMap(input: unknown, maxValue: number): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {}
  }
  const safe: Record<string, string> = {}
  for (const [key, value] of Object.entries(input)) {
    if (
      /^[a-z][a-z0-9_.-]{0,40}$/.test(key) &&
      typeof value === 'string' &&
      value.trim().length > 0 &&
      value.length <= maxValue
    ) {
      safe[key] = value.trim()
    }
  }
  return safe
}

export function exportPortableMemory(input: PortableMemoryInput): string {
  const memory: PortableMemory = {
    version: 2,
    source: { kind: 'orca-personal-memory', label: confirmedLabel },
    confirmed_preferences: safeMap(input.confirmed_preferences, 200),
    temporary_instruction:
      typeof input.temporary_instruction === 'string' &&
      input.temporary_instruction.trim().length <= 500
        ? input.temporary_instruction.trim() || null
        : null,
    project_context: safeMap(input.project_context, 300),
    feedback: Array.isArray(input.feedback)
      ? input.feedback
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim().slice(0, 300))
          .slice(0, 20)
      : [],
    ...(input.routing_stats !== undefined
      ? { routing_stats: safeRoutingStats(input.routing_stats) }
      : {})
  }
  return JSON.stringify(memory, null, 2) + '\n'
}

export function importPortableMemory(raw: string): PortableMemory {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('记忆文件不是有效 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('记忆文件格式不受支持')
  }
  const value = parsed as Record<string, unknown>
  const source = value.source
  if (
    value.version !== 2 ||
    !source ||
    typeof source !== 'object' ||
    Array.isArray(source) ||
    (source as Record<string, unknown>).kind !== 'orca-personal-memory' ||
    ((source as Record<string, unknown>).label !== undefined &&
      (source as Record<string, unknown>).label !== 'user-confirmed')
  ) {
    throw new Error('记忆文件版本或来源不受支持')
  }
  const confirmed = safeMap(value.confirmed_preferences, 200)
  const project = safeMap(value.project_context, 300)
  const routingStats = safeRoutingStats(value.routing_stats)
  const temporary =
    typeof value.temporary_instruction === 'string' &&
    value.temporary_instruction.trim().length <= 500
      ? value.temporary_instruction.trim() || null
      : value.temporary_instruction === null
        ? null
        : (() => {
            throw new Error('临时指令格式不受支持')
          })()
  if (
    !Array.isArray(value.feedback) ||
    value.feedback.some((item) => typeof item !== 'string' || item.trim().length === 0)
  ) {
    throw new Error('反馈字段格式不受支持')
  }
  const feedback = value.feedback.map((item) => item.trim().slice(0, 300)).slice(0, 20)
  if (Object.keys(confirmed).some((key) => Object.hasOwn(project, key))) {
    throw new Error('确认偏好与项目上下文存在键冲突')
  }
  return {
    version: 2,
    source: { kind: 'orca-personal-memory', label: confirmedLabel },
    confirmed_preferences: confirmed,
    temporary_instruction: temporary,
    project_context: project,
    feedback,
    ...(value.routing_stats !== undefined ? { routing_stats: routingStats } : {})
  }
}

export function modelUnavailableMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (/timeout|timed out|超时/i.test(message)) {
    return '模型超时，已降级为只读建议。没有创建事项或执行动作。'
  }
  return '模型暂不可用，已保留原对话。没有创建事项或执行动作。'
}
export function personalOnly(input: PortableMemory): PortableMemory {
  return {
    ...emptyPortableMemory(),
    confirmed_preferences: safeMap(input.confirmed_preferences, 200),
    ...(input.routing_stats !== undefined
      ? { routing_stats: safeRoutingStats(input.routing_stats) }
      : {})
  }
}

export function mergePreferences(current: PortableMemory, raw: string): PortableMemory {
  if (raw.length > 16384) {
    throw new Error('偏好文件过大')
  }
  const input = importPortableMemory(raw)
  const source = JSON.parse(raw)
  if (
    source.source.label !== 'user-confirmed' ||
    !source.confirmed_preferences ||
    Array.isArray(source.confirmed_preferences) ||
    typeof source.confirmed_preferences !== 'object' ||
    Object.keys(source.confirmed_preferences).length !==
      Object.keys(input.confirmed_preferences).length ||
    input.temporary_instruction ||
    Object.keys(input.project_context).length ||
    input.feedback.length
  ) {
    throw new Error('仅导入已确认的个人偏好')
  }
  const next = personalOnly(current)
  for (const [key, value] of Object.entries(input.confirmed_preferences)) {
    if (next.confirmed_preferences[key] && next.confirmed_preferences[key] !== value) {
      throw new Error('原偏好冲突')
    }
    next.confirmed_preferences[key] = value
  }
  if (input.routing_stats !== undefined) {
    next.routing_stats = safeRoutingStats(input.routing_stats)
  }
  return next
}
