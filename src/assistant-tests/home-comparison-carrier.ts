import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import * as z from 'zod'
import { resolveOrchestrationCliExecutable } from '../cli/orchestration/recovery/orchestration-recovery-command'
import { RuntimeClient } from '../cli/runtime/client'
import { readPublicComparisonEvidence } from '../main/bots/assistant-public-comparison-source'
import { isBotAnswerTo } from '../main/runtime/rpc/methods/orchestration/messaging/bot-request-answer'
import { parseOrcaSessionAddress } from '../shared/agent-session/identity/orca-session-address'
import {
  injectedSessionAddress,
  readInjectedAgentSessionId,
  REMOTE_RUNTIME_SELECTOR_ENV_KEYS
} from '../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { Bot } from '../shared/bot-types'
import type { OrchestrationMutationRequestShowResult } from '../shared/orchestration/orchestration-mutation-request'
import { lazyZodSchema } from '../shared/schema/lazy-zod-schema'
import {
  HOME_COMPARISON_REQUEST_ID,
  HomeComparisonAnswer,
  HomeComparisonMessageId,
  PUBLIC_COMPARISON_SHAS,
  type HomeComparisonReply
} from '../shared/rpc-contract/speech/public-comparison'
import type { HomeComparisonCarrier, HomeComparisonResultBody } from './home-comparison-ledger'

const runCli = promisify(execFile)
const botName = '验收-Bot'
const subject = HOME_COMPARISON_REQUEST_ID
const orchestrationRequestId = '38c7da62-083f-40dd-bd17-59b246a97051'

const carrierMail = lazyZodSchema(() =>
  z.object({
    id: HomeComparisonMessageId,
    from_handle: z.string().min(1),
    to_handle: z.string().min(1),
    subject: z.string(),
    type: z.string(),
    thread_id: z.string().nullable(),
    body: z.string().nullable(),
    payload: z.string().nullable()
  })
)

type CarrierMail = z.output<typeof carrierMail>

export function matchingHomeReply(
  messages: readonly unknown[],
  messageId: string,
  home: string,
  terminal: string
) {
  for (const value of messages) {
    const reply = carrierMail.safeParse(value)
    if (
      reply.success &&
      reply.data.thread_id === messageId &&
      parseOrcaSessionAddress(reply.data.from_handle) === home &&
      reply.data.to_handle === terminal &&
      isBotAnswerTo(reply.data.payload, messageId)
    ) {
      const answer = HomeComparisonAnswer.safeParse(
        reply.data.body?.trim().replaceAll('\r\n', '\n')
      )
      if (answer.success) {
        return { replyId: reply.data.id, answer: answer.data }
      }
    }
  }
  return undefined
}

export function createHomeComparisonCarrier(home: string): HomeComparisonCarrier {
  const agentSessionId = readInjectedAgentSessionId()
  const senderHandle = injectedSessionAddress()
  const dispatch = process.env.ORCA_ASSISTANT_HOME_ACCEPTANCE_DISPATCH
  if (
    !agentSessionId ||
    !senderHandle ||
    !dispatch ||
    !/^ctx_[0-9a-z]+$/.test(dispatch) ||
    REMOTE_RUNTIME_SELECTOR_ENV_KEYS.some((key) => process.env[key])
  ) {
    throw new Error('public_comparison_home_local_sender_required')
  }
  const runtime = new RuntimeClient(undefined, 8_000, null, null)
  const sender = `orca_session_id:${agentSessionId}`

  async function requestStatus() {
    const { result } = await runtime.call<OrchestrationMutationRequestShowResult>(
      'orchestration.requestShow',
      { request: orchestrationRequestId }
    )
    if (result.requestId !== orchestrationRequestId) {
      throw new Error('public_comparison_home_carrier_request_mismatch')
    }
    return result
  }

  function sentMessage(raw: unknown): CarrierMail {
    const { message } = z.object({ message: carrierMail }).parse(raw)
    if (
      message.subject !== subject ||
      message.type !== 'question' ||
      message.from_handle !== senderHandle ||
      (parseOrcaSessionAddress(message.to_handle) !== home &&
        !/^run:[a-z0-9_-]+$/i.test(message.to_handle)) ||
      !message.body?.startsWith(`${subject}\n`) ||
      !PUBLIC_COMPARISON_SHAS.every((sha) => message.body?.includes(`\n${sha} `))
    ) {
      throw new Error('public_comparison_home_carrier_receipt_mismatch')
    }
    return message
  }

  async function verifyTarget() {
    const { result } = await runtime.call<{ bots: Bot[]; botsEnabled?: boolean }>('bots.list')
    const matches = result.bots.filter(({ name }) => name === botName)
    const target = matches.length === 1 ? matches[0] : undefined
    if (
      !result.botsEnabled ||
      !target ||
      target.agent !== 'dsh' ||
      target.chatSessionId !== home ||
      target.paused ||
      target.shareViewer ||
      target.shares?.length ||
      target.members.length ||
      result.bots.some(({ chatSessionId }) => chatSessionId === agentSessionId)
    ) {
      throw new Error('public_comparison_home_target_unverified')
    }
  }

  async function verifiedMailbox(from: string) {
    const { result } = await runtime.call<{ dispatch: { id: string; assigneeHandle: string } }>(
      'orchestration.workerShow',
      { dispatch }
    )
    if (result.dispatch.id !== dispatch || result.dispatch.assigneeHandle !== from) {
      throw new Error('public_comparison_home_dispatch_mismatch')
    }
    return `dispatch:${dispatch}`
  }

  return {
    async prepare() {
      const state = await requestStatus()
      if (state.state !== 'absent') {
        return undefined
      }
      await verifiedMailbox(senderHandle)
      await verifyTarget()
      const evidence = await readPublicComparisonEvidence()
      const body = [
        subject,
        ...evidence.map(({ sha, title }) => `${sha} ${title}`),
        '请仅根据这两条公开提交标题，用中文回复两行，分别以「差别：」和「无法断定：」开头。',
        '仅通过本问题的原回信渠道答复。不要调用其他工具、查资料、改文件、转派或外发。'
      ].join('\n')
      return async (): Promise<HomeComparisonResultBody | undefined> => {
        await verifyTarget()
        const { stdout } = await runCli(
          resolveOrchestrationCliExecutable(),
          [
            'orchestration',
            'send',
            '--from',
            sender,
            '--to',
            `bot:${botName}`,
            '--chat',
            home,
            '--type',
            'question',
            '--subject',
            subject,
            '--body',
            body,
            '--retry-request',
            orchestrationRequestId,
            '--json',
            '--full'
          ],
          { windowsHide: true, timeout: 45_000, maxBuffer: 128_000 }
        )
        const message = sentMessage(
          z.object({ result: z.unknown() }).parse(JSON.parse(stdout)).result
        )
        return { requestId: HOME_COMPARISON_REQUEST_ID, state: 'sent', messageId: message.id }
      }
    },
    async recover(prior: HomeComparisonReply) {
      const state = await requestStatus()
      if (state.state !== 'completed' || state.method !== 'orchestration.send') {
        return undefined
      }
      const message = sentMessage(state.receipt)
      if ('messageId' in prior && prior.messageId !== message.id) {
        throw new Error('public_comparison_home_original_message_mismatch')
      }
      const sent = {
        requestId: HOME_COMPARISON_REQUEST_ID,
        state: 'sent',
        messageId: message.id
      } as const
      const terminal = await verifiedMailbox(message.from_handle)
      const { result: inbox } = await runtime.call<{ messages: unknown[] }>('orchestration.inbox', {
        terminal,
        limit: 16
      })
      const answer = matchingHomeReply(inbox.messages, message.id, home, terminal)
      return answer ? { ...sent, ...answer, state: 'answered' } : sent
    }
  }
}
