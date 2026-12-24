import {
  PLAIN_TEXT_QA_MODE,
  plainTextSafetyRefusal
} from '../../../src/shared/rpc-contract/speech/plain-text-qa'
import type { UnvalidatedRpcRequestPort } from '../transport/rpc/unvalidated-rpc-request-port'
import type {
  DispatchAck,
  DispatchAdapter,
  DispatchRequest,
  HaltAck,
  Observation,
  ObservationRequest
} from './multi-bot-scheduler-types'
import { readPlainTextReceipt, submitPlainTextQuestion } from './plain-text-qa-service'

/** Real dispatch for explicit project-free plain-text Q&A via paired mobile RPC to regular Bot Homes. */
export function createPlainTextDispatchAdapter(client: UnvalidatedRpcRequestPort): DispatchAdapter {
  return {
    kind: 'orca-plain-text-home-rpc',
    async dispatch(request: DispatchRequest): Promise<DispatchAck> {
      if (
        request.scope !== PLAIN_TEXT_QA_MODE ||
        request.projectId !== '' ||
        request.sideEffect ||
        plainTextSafetyRefusal(request.goal)
      ) {
        return {
          kind: 'refused',
          reason: '普通文本通道仅接受显式无项目、无动作的纯文本问答。'
        }
      }
      try {
        const reply = await submitPlainTextQuestion(client, {
          action: 'submit',
          mode: PLAIN_TEXT_QA_MODE,
          projectScope: 'none',
          attachments: [],
          includeMemory: false,
          includeHistory: false,
          allowActions: false,
          graphId: request.graphId,
          subtaskId: request.subtaskId,
          requestId: request.requestId,
          botId: request.botId,
          botName: request.botName,
          question: request.goal
        })
        if (reply.state === 'sent' || reply.state === 'answered') {
          return { kind: 'accepted', eventId: reply.messageId }
        }
        return { kind: 'unknown', reason: '投递结果未知，保留账本回执并继续回查' }
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        if (
          /plain_text_qa_(?:refused|target|safety|cap|ledger_mismatch|owner_phone|disabled|unavailable)/.test(
            message
          )
        ) {
          return { kind: 'refused', reason: message }
        }
        return { kind: 'unknown', reason: '投递结果未知，保留账本回执并继续回查' }
      }
    },
    async observe(request: ObservationRequest): Promise<Observation> {
      try {
        const reply = await readPlainTextReceipt(client, {
          action: 'receipt',
          graphId: request.graphId,
          subtaskId: request.subtaskId,
          requestId: request.requestId
        })
        if (reply.state === 'answered') {
          return { kind: 'succeeded', result: reply.answer }
        }
        if (reply.state === 'sent') {
          return { kind: 'running' }
        }
        return { kind: 'unknown', reason: '等待核对常规 Home 原投递回执' }
      } catch {
        return { kind: 'unknown', reason: '暂时无法核验常规 Home 回执，等待重连' }
      }
    },
    async halt(): Promise<HaltAck> {
      return {
        kind: 'refused',
        reason: '常规 Home 会话无法撤回已发问题，后续结果已在本地隔离。'
      }
    }
  }
}
