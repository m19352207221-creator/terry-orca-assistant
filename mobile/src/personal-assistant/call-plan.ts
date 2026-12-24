import {
  AssistantReply,
  type ChecklistArtifact,
  AssistantRequest,
  type AssistantReplyData,
  type AssistantRequestData
} from '../../../src/shared/rpc-contract/speech/assistant-call'
import type { BotItem } from '../../../src/shared/bots/bot-items'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { readBotItems } from '../bots/items/bot-item-operations'
export { messageFor, createDelegation } from './delegation'
import { availableWork, type PortableMemory } from './native-assistant-policy'
import type { AssistantReceipt } from './assistant-service'

const planner = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'speech.assistant-plan',
    method: 'speech.assistant.plan',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('assistant-plan', AssistantReply)
  })
)
export type Target = { item: BotItem; bot: string; model: string | null; agent: string }
export type Proposal = AssistantReplyData & {
  utterance: string
  revision: number
  created: number
  target?: Target
  blocked?: string
  routeReason?: string
  /** The learning entries that moved this candidate, shown on the phone. */
  routeBasis?: string[]
}
export type Receipt = AssistantReceipt & {
  result?: string
  files?: string[]
  artifact?: ChecklistArtifact
  dispatch?: string
  unknown?: boolean
  replacedBy?: string
  replaces?: string
}
const refs = ['r1', 'r2', 'r3', 'r4', 'r5'] as const
/** A long phone call can outlive the user's approval of the item list. Never
 * enlarge it on refresh or send titles added by another device. */
export async function verifyScope(
  client: RpcClient,
  scope: Target[],
  live: (t: Target) => boolean,
  editing?: string
) {
  const byBot = new Map<string, ReturnType<typeof readBotItems>>()
  for (const { item } of scope) {
    if (!byBot.has(item.owner.botId)) {
      byBot.set(
        item.owner.botId,
        readBotItems(client, item.owner.botId, { closedOnly: false, chatIds: [item.chat.id] })
      )
    }
  }
  for (const target of scope) {
    const item = target.item
    const read = await byBot.get(item.owner.botId)
    const found =
      read?.kind === 'read' ? read.value.items.find((i) => i.uid === item.uid) : undefined
    const editingThis = editing === item.uid
    if (
      !found ||
      !live(target) ||
      found.owner.botId !== item.owner.botId ||
      found.chat.id !== item.chat.id ||
      found.title !== item.title ||
      (!editingThis && item.version !== found.version) ||
      !availableWork(
        editingThis && found.status === 'working' ? { ...found, status: 'planned' } : found
      )
    ) {
      throw new Error('scope_changed')
    }
  }
}

export function plannerInput(
  sessionId: string,
  requestId: string,
  utterance: string,
  scope: Target[],
  memory: PortableMemory,
  prior?: Proposal
): AssistantRequestData {
  const style = memory.confirmed_preferences.style
  const evidence = scope.map(({ item }, index) => ({
    ref: refs[index],
    updated: item.lastActivityAt,
    local: { uid: item.uid, version: item.version },
    title: item.title.slice(0, 160)
  }))
  const previous = prior?.target && scope.findIndex((t) => t.item.uid === prior.target?.item.uid)
  return AssistantRequest.parse({
    sessionId,
    requestId,
    utterance,
    consent: 'subscription-only',
    evidence,
    previous:
      prior && typeof previous === 'number' && previous >= 0
        ? { ref: refs[previous], goal: prior.decision.goal }
        : null,
    style: ['先说结论', '先给动作', '简短'].includes(style ?? '') ? style : null
  })
}

export function failure(error: unknown) {
  const s = String(error)
  if (/budget|subscription/.test(s)) {
    return '订阅额度不足、未知或已达上限，保持只读。'
  }
  if (/timeout|timed out|超时/i.test(s)) {
    return '模型超时，已放弃本次建议。'
  }
  if (/busy/.test(s)) {
    return '电脑正在处理上一句，请稍后重试。'
  }
  if (/invalid|parse|incompatible|mismatch/i.test(s)) {
    return '响应格式或引用不符，未采纳。'
  }
  if (/changed/.test(s)) {
    return '工作范围已变化，请重新读取。'
  }
  return '连接、权限、模型或电脑版本不可用，未执行。'
}

export async function suggest(
  client: RpcClient,
  request: AssistantRequestData,
  scope: Target[],
  revision: number,
  signal?: AbortSignal
): Promise<Proposal> {
  if (
    scope.length !== request.evidence.length ||
    scope.some(
      ({ item }, i) =>
        !availableWork(item) ||
        item.title.slice(0, 160) !== request.evidence[i]?.title ||
        item.lastActivityAt !== request.evidence[i]?.updated ||
        refs[i] !== request.evidence[i]?.ref
    )
  ) {
    throw new Error('scope_changed')
  }
  const result = planner.interpret(
    await planner.request(client, request, { signal, timeoutMs: 52000, failWhenDisconnected: true })
  )
  if (signal?.aborted || result.requestId !== request.requestId) {
    throw new Error('request_mismatch')
  }
  const { ref, action } = result.decision
  const target = scope[request.evidence.findIndex((e) => e.ref === ref)]
  if ((ref !== 'none' && !target) || (!target && ['summary', 'checklist'].includes(action))) {
    throw new Error('ref_mismatch')
  }
  const blocked =
    action === 'external' || action === 'paid'
      ? '外发、文件修改及额外付费不在授权内'
      : action === 'clarify'
        ? '请补充或纠正目标'
        : ['pause', 'cancel', 'retry'].includes(action)
          ? '请在对应回执上确认操作'
          : !target?.model || target.agent !== 'codex'
            ? '候选模型或订阅方式未明确，仅供参考'
            : undefined
  return { ...result, target, revision, utterance: request.utterance, created: Date.now(), blocked }
}
