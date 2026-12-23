import type { NativeChatMessage } from '../../../src/shared/native-chat/native-chat-types'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import {
  type AssistantModel,
  type AssistantPlan,
  type PlanContext,
  validateAssistantPlan
} from './assistant-service'

export type AssistantBridgeRequest = {
  agent: string
  sessionId: string
  requestId: string
  evidence: PlanContext
  timeoutMs?: number
}

export type AssistantBridgeResponse =
  | {
      status: 'waiting'
      requestId: string
      modelLabel: string | null
      evidenceRefs: string[]
      plan: null
      hostEventId: null
    }
  | {
      status: 'plan'
      requestId: string
      modelLabel: string
      evidenceRefs: string[]
      plan: AssistantPlan
      hostEventId: string
    }
  | {
      status: 'failed' | 'parse-failed' | 'timeout'
      requestId: string
      modelLabel: string | null
      evidenceRefs: string[]
      plan: null
      hostEventId: string | null
      error: string
    }

export type AssistantBridgeHandlers = {
  onUpdate: (response: AssistantBridgeResponse) => void
}

type StreamFrame = {
  type?: string
  message?: string
  error?: string
  messages?: unknown
}

function textOf(message: NativeChatMessage): string {
  return message.blocks
    .filter(
      (block): block is Extract<(typeof message.blocks)[number], { type: 'text' }> =>
        block.type === 'text'
    )
    .map((block) => block.text)
    .join('\n')
}

function parseJson(text: string): unknown | null {
  const fenced = String.fromCharCode(96)
  const trimmed = text
    .trim()
    .replace(new RegExp('^' + fenced.repeat(3) + '(?:json)?\\s*', 'i'), '')
    .replace(new RegExp('\\s*' + fenced.repeat(3) + '$'), '')
  try {
    return JSON.parse(trimmed)
  } catch {
    return null
  }
}

function assistantMessages(messages: unknown): NativeChatMessage[] {
  if (!Array.isArray(messages)) return []
  return messages.filter(
    (message): message is NativeChatMessage =>
      Boolean(message) &&
      typeof message === 'object' &&
      (message as { role?: unknown }).role === 'assistant' &&
      typeof (message as { id?: unknown }).id === 'string' &&
      Array.isArray((message as { blocks?: unknown }).blocks)
  )
}

function errorResponse(
  request: AssistantBridgeRequest,
  status: 'failed' | 'parse-failed' | 'timeout',
  error: string,
  message?: NativeChatMessage
): AssistantBridgeResponse {
  return {
    status,
    requestId: request.requestId,
    modelLabel: message?.model ?? message?.provider ?? null,
    evidenceRefs: [],
    plan: null,
    hostEventId: message?.id ?? null,
    error
  }
}

/**
 * Subscribe through the authenticated native-chat stream. The host remains the authority. This
 * bridge stores no transcript and only emits the one assistant row containing our request marker.
 */
export function subscribeAssistantResponse(
  client: RpcClient,
  request: AssistantBridgeRequest,
  handlers: AssistantBridgeHandlers
): () => void {
  let settled = false
  handlers.onUpdate({
    status: 'waiting',
    requestId: request.requestId,
    modelLabel: null,
    evidenceRefs: request.evidence.evidence.map((item) => item.uid),
    plan: null,
    hostEventId: null
  })
  const finish = (response: AssistantBridgeResponse) => {
    if (settled) return
    settled = response.status !== 'waiting'
    handlers.onUpdate(response)
  }
  const timeout = setTimeout(() => {
    finish(errorResponse(request, 'timeout', '主聊天在时限内没有返回结构化计划'))
  }, request.timeoutMs ?? 90_000)
  const stop = () => {
    clearTimeout(timeout)
    settled = true
    unsubscribe()
  }
  const unsubscribe = client.subscribe(
    'nativeChat.subscribe',
    {
      agent: request.agent,
      sessionId: request.sessionId,
      limit: 2,
      subscriptionId: 'personal-assistant:' + request.requestId,
      capabilities: { transcriptPending: 1, transcriptSourceOrder: 1 }
    },
    (raw) => {
      if (settled) return
      const frame = raw as StreamFrame
      if (frame.type === 'error' || frame.error) {
        finish(errorResponse(request, 'failed', frame.message ?? frame.error ?? '宿主回执失败'))
        return
      }
      const rows = assistantMessages(frame.messages)
      const row = rows.find((message) => textOf(message).includes(request.requestId))
      if (!row) return
      const parsed = parseJson(textOf(row))
      if (parsed === null) {
        finish(errorResponse(request, 'parse-failed', '模型回执不是严格 JSON，已拒绝猜测计划', row))
        return
      }
      const result = validateAssistantPlan(parsed, request.evidence)
      if (result.kind === 'invalid') {
        finish(errorResponse(request, 'parse-failed', result.reason, row))
        return
      }
      const model: AssistantModel = result.plan.model
      finish({
        status: 'plan',
        requestId: request.requestId,
        modelLabel: row.model ?? row.provider ?? model.name,
        evidenceRefs: result.plan.references.map((reference) => reference.uid),
        plan: result.plan,
        hostEventId: row.id
      })
    }
  )
  return stop
}
