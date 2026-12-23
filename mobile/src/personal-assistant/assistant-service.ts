import type { BotItem, BotItemStatus } from '../../../src/shared/bots/bot-items'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { commentOnBotItem, readBotItem, setBotItemsStatus } from '../bots/items/bot-item-operations'

export type AssistantModel = {
  name: string
  calls: number | 'unknown'
  cost: 'unknown' | 'none' | 'paid'
}

export type AssistantPlan = {
  version: 1
  revision: number
  goal: string
  rationale: string
  references: Array<{ uid: string; number: number; title: string }>
  candidate_bot: { id: string; name: string }
  model: AssistantModel
  expected_calls: number | 'unknown'
  expected_cost: 'unknown' | 'none' | 'paid'
  side_effects: string[]
  requires_confirmation: true
}

export type PlanContext = {
  evidence: readonly {
    uid: string
    number: number
    title: string
    status: BotItemStatus
    snoozedUntil: number | null
    updatedAt: number
  }[]
  candidateBot: { id: string; name: string }
  model: AssistantModel
  now?: number
}

export type PlanValidation =
  | { kind: 'valid'; plan: AssistantPlan }
  | { kind: 'invalid'; reason: string }

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function shortText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max
    ? value.trim()
    : null
}

function parseModelPlan(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string') return record(raw)
  const fenced = String.fromCharCode(96)
  const trimmed = raw
    .trim()
    .replace(new RegExp('^' + fenced.repeat(3) + '(?:json)?\\s*', 'i'), '')
    .replace(new RegExp('\\s*' + fenced.repeat(3) + '$'), '')
  try {
    return record(JSON.parse(trimmed))
  } catch {
    return null
  }
}

function allowedReference(
  value: unknown,
  context: PlanContext
): { uid: string; number: number; title: string } | null {
  const ref = record(value)
  if (!ref || typeof ref.uid !== 'string') return null
  const found = context.evidence.find((item) => item.uid === ref.uid)
  return found ? { uid: found.uid, number: found.number, title: found.title } : null
}

/** Validate the model's structured response against the phone's allow-listed evidence. */
export function validateAssistantPlan(raw: unknown, context: PlanContext): PlanValidation {
  const value = parseModelPlan(raw)
  if (!value) return { kind: 'invalid', reason: '模型没有返回可解析的结构化计划' }
  const goal = shortText(value.goal, 500)
  const rationale = shortText(value.rationale, 1_000)
  const refs = Array.isArray(value.references)
    ? value.references
        .map((item) => allowedReference(item, context))
        .filter((item) => item !== null)
    : []
  if (!goal || !rationale || refs.length === 0) {
    return { kind: 'invalid', reason: '计划缺少目标、理由或允许事项引用' }
  }
  const sideEffects = Array.isArray(value.side_effects)
    ? value.side_effects
        .map((item) => shortText(item, 240))
        .filter((item): item is string => item !== null)
        .slice(0, 8)
    : []
  const bot = record(value.candidate_bot)
  if (!bot || bot.id !== context.candidateBot.id) {
    return { kind: 'invalid', reason: '候选 Bot 不在当前已授权连接中' }
  }
  const candidateModel = record(value.model)
  const modelName = shortText(candidateModel?.name, 160)
  if (!modelName || (context.model.name !== 'unknown' && modelName !== context.model.name)) {
    return { kind: 'invalid', reason: '模型名称与当前连接不一致，不能静默切换' }
  }
  if (value.requires_confirmation !== true) {
    return { kind: 'invalid', reason: '有副作用的计划必须要求明确确认' }
  }
  const expectedCalls =
    value.expected_calls === 'unknown'
      ? 'unknown'
      : typeof value.expected_calls === 'number' &&
          Number.isInteger(value.expected_calls) &&
          value.expected_calls > 0 &&
          value.expected_calls <= 10
        ? value.expected_calls
        : 'unknown'
  const expectedCost =
    value.expected_cost === 'none' ||
    value.expected_cost === 'paid' ||
    value.expected_cost === 'unknown'
      ? value.expected_cost
      : 'unknown'
  const now = context.now ?? Date.now()
  const executable = refs.every((ref) => {
    const item = context.evidence.find((entry) => entry.uid === ref.uid)
    return (
      item &&
      item.status !== 'waiting' &&
      item.status !== 'canceled' &&
      item.status !== 'done' &&
      (item.snoozedUntil === null || item.snoozedUntil <= now)
    )
  })
  if (!executable) return { kind: 'invalid', reason: '计划引用了暂停、关闭或暂时隐藏的事项' }
  return {
    kind: 'valid',
    plan: {
      version: 1,
      revision: 1,
      goal,
      rationale,
      references: refs,
      candidate_bot: { id: context.candidateBot.id, name: context.candidateBot.name },
      model: { ...context.model, name: modelName },
      expected_calls: expectedCalls,
      expected_cost: expectedCost,
      side_effects: sideEffects,
      requires_confirmation: true
    }
  }
}

export type RunState = 'queued' | 'running' | 'paused' | 'failed' | 'succeeded' | 'canceled'

export type AssistantReceipt = {
  requestId: string
  itemUid: string
  revision: number
  model: string
  state: RunState
  eventId?: string
  reason?: string
  createdAt: number
}

export type AssistantTransport = {
  comment(
    uid: string,
    text: string,
    extra: { requestId: string; plain: true }
  ): Promise<
    | { kind: 'done'; result?: unknown }
    | { kind: 'refused'; message: string; code?: string }
    | { kind: 'unknown' }
    | { kind: 'not-sent' }
  >
  setStatus(
    uid: string,
    status: 'waiting' | 'canceled',
    note: string
  ): Promise<{ kind: string; message?: string }>
  read(
    uid: string
  ): Promise<
    | { kind: 'read'; value: { item: Pick<BotItem, 'status' | 'closeNote'> } }
    | { kind: 'failed'; message?: string }
  >
}

export type AssistantService = {
  execute(plan: AssistantPlan, confirmation: boolean, requestId: string): Promise<AssistantReceipt>
  revise(previous: AssistantPlan, next: AssistantPlan): AssistantPlan
  pause(receipt: AssistantReceipt): Promise<AssistantReceipt>
  cancel(receipt: AssistantReceipt): Promise<AssistantReceipt>
  retry(plan: AssistantPlan, requestId: string): Promise<AssistantReceipt>
  observe(receipt: AssistantReceipt): Promise<AssistantReceipt>
}

function eventIdFrom(value: unknown): string | undefined {
  const object = record(value)
  return typeof object?.eventId === 'string' ? object.eventId : undefined
}

function failedReceipt(
  requestId: string,
  plan: AssistantPlan,
  itemUid: string,
  reason: string
): AssistantReceipt {
  return {
    requestId,
    itemUid,
    revision: plan.revision,
    model: plan.model.name,
    state: 'failed',
    reason,
    createdAt: Date.now()
  }
}

/** Real Orca adapter. Writes only through the existing owner comment and status RPCs. */
export function createAssistantService(transport: AssistantTransport): AssistantService {
  const execute = async (
    plan: AssistantPlan,
    confirmation: boolean,
    requestId: string
  ): Promise<AssistantReceipt> => {
    const itemUid = plan.references[0]?.uid
    if (!itemUid) return failedReceipt(requestId, plan, '', '计划没有可执行事项')
    if (!confirmation) {
      return failedReceipt(requestId, plan, itemUid, '需要明确确认后才执行')
    }
    if (plan.expected_cost === 'paid') {
      return failedReceipt(requestId, plan, itemUid, '当前策略拒绝需要付费的执行')
    }
    const outcome = await transport.comment(
      itemUid,
      [
        '[personal-assistant]',
        'revision=' + plan.revision,
        'goal=' + plan.goal,
        'rationale=' + plan.rationale,
        'side_effects=' + (plan.side_effects.join(' | ') || 'none'),
        '请只按本计划执行一次，并在事项回执中报告步骤、模型、状态和成果标识。'
      ].join('\n'),
      { requestId, plain: true }
    )
    if (outcome.kind !== 'done') {
      return failedReceipt(
        requestId,
        plan,
        itemUid,
        outcome.kind === 'refused'
          ? outcome.message
          : outcome.kind === 'unknown'
            ? '连接在发送后中断，结果未知，请读取原事项后再决定是否重试'
            : '请求未发送'
      )
    }
    return {
      requestId,
      itemUid,
      revision: plan.revision,
      model: plan.model.name,
      state: 'queued',
      eventId: eventIdFrom(outcome.result),
      createdAt: Date.now()
    }
  }

  return {
    execute,
    revise(previous, next) {
      return { ...next, revision: previous.revision + 1 }
    },
    async pause(receipt) {
      const result = await transport.setStatus(
        receipt.itemUid,
        'waiting',
        '个人助理请求暂停，等待用户继续'
      )
      return result.kind === 'done'
        ? { ...receipt, state: 'paused' }
        : { ...receipt, state: 'failed', reason: result.message ?? '暂停被拒绝' }
    },
    async cancel(receipt) {
      const result = await transport.setStatus(receipt.itemUid, 'canceled', '个人助理请求取消')
      return result.kind === 'done'
        ? { ...receipt, state: 'canceled' }
        : { ...receipt, state: 'failed', reason: result.message ?? '取消被拒绝' }
    },
    async retry(plan, requestId) {
      return execute(plan, true, requestId)
    },
    async observe(receipt) {
      const result = await transport.read(receipt.itemUid)
      if (result.kind !== 'read') {
        return { ...receipt, state: 'failed', reason: result.message ?? '无法读取事项状态' }
      }
      const status = result.value.item.status
      const state: RunState =
        status === 'working' || status === 'planned'
          ? 'running'
          : status === 'waiting'
            ? 'paused'
            : status === 'canceled'
              ? 'canceled'
              : status === 'done'
                ? 'succeeded'
                : 'failed'
      return { ...receipt, state }
    }
  }
}

/** Binds the policy service to Orca's existing mobile owner RPCs. */
export function createOrcaAssistantService(
  client: RpcClient,
  options: { cancelTakesNoReason: boolean }
): AssistantService {
  return createAssistantService({
    comment: (uid, text, extra) => commentOnBotItem(client, uid, text, extra),
    setStatus: (uid, status, note) =>
      setBotItemsStatus(client, [uid], status, note, options.cancelTakesNoReason),
    read: async (uid) => {
      const result = await readBotItem(client, uid, { newest: true })
      return result.kind === 'read'
        ? { kind: 'read', value: { item: result.value.item } }
        : { kind: 'failed', message: '无法读取事项状态' }
    }
  })
}
