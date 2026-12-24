import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import * as z from 'zod'
import { resolveOrchestrationCliExecutable } from '../cli/orchestration/recovery/orchestration-recovery-command'
import { RuntimeClient } from '../cli/runtime/client'
import { sanitizePlainTextModel } from '../main/bots/assistant-plain-text-qa'
import { isBotAnswerTo } from '../main/runtime/rpc/methods/orchestration/messaging/bot-request-answer'
import { parseOrcaSessionAddress } from '../shared/agent-session/identity/orca-session-address'
import {
  injectedSessionAddress,
  readInjectedAgentSessionId,
  REMOTE_RUNTIME_SELECTOR_ENV_KEYS
} from '../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { BotRosterEntry } from '../shared/bot-roster'
import type { Bot } from '../shared/bot-types'
import type { OrchestrationMutationRequestShowResult } from '../shared/orchestration/orchestration-mutation-request'
import {
  isPersonalOrPersonaBot,
  PLAIN_TEXT_QA_MODE,
  PLAIN_TEXT_QA_RISK_DISCLOSURE,
  PlainTextQaCatalogResult,
  PlainTextQaMessageId,
  plainTextSafetyRefusal,
  type PlainTextQaBot,
  type PlainTextQaCatalog,
  type PlainTextQaSubmitInput
} from '../shared/rpc-contract/speech/plain-text-qa'
import { lazyZodSchema } from '../shared/schema/lazy-zod-schema'
import type {
  PlainTextHomeCarrier,
  PlainTextLedgerRecord,
  PlainTextQaSettledBody
} from './plain-text-home-ledger'

const runCli = promisify(execFile)

const carrierMail = lazyZodSchema(() =>
  z.object({
    id: PlainTextQaMessageId,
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

export function plainTextSubject(requestId: string): string {
  return `普通文本问答 [${requestId}]`
}

export function plainTextQuestionBody(requestId: string, question: string): string {
  return [
    `普通文本问答（显式无项目、无附件、无记忆历史） [${requestId}]`,
    '请仅根据下面这段文本直接回答，用简明中文作答。不要执行其他工具、不要转派、不要查询项目或文件、不要外发、不要新增付费服务。仅通过本问题的原回信渠道答复。',
    `问题：${question}`
  ].join('\n')
}

export function matchingPlainTextReply(
  messages: readonly unknown[],
  messageId: string,
  home: string,
  terminal: string
): { replyId: string; answer: string } | undefined {
  for (const value of messages) {
    const reply = carrierMail.safeParse(value)
    if (
      reply.success &&
      reply.data.thread_id === messageId &&
      parseOrcaSessionAddress(reply.data.from_handle) === home &&
      reply.data.to_handle === terminal &&
      isBotAnswerTo(reply.data.payload, messageId)
    ) {
      const answer = reply.data.body?.trim().replaceAll('\r\n', '\n') ?? ''
      if (answer.length >= 1 && answer.length <= 8000) {
        return { replyId: reply.data.id, answer }
      }
    }
  }
  return undefined
}

export function createInstalledHostPlainTextCarrier(options?: {
  dispatch?: string
}): PlainTextHomeCarrier & { catalog: () => Promise<PlainTextQaCatalog> } {
  const agentSessionId = readInjectedAgentSessionId()
  const senderHandle = injectedSessionAddress()
  const dispatch =
    options?.dispatch ??
    process.env.ORCA_ASSISTANT_PLAIN_TEXT_DISPATCH ??
    process.env.ORCA_ASSISTANT_HOME_ACCEPTANCE_DISPATCH
  if (
    !agentSessionId ||
    !senderHandle ||
    !dispatch ||
    !/^ctx_[0-9a-z]+$/.test(dispatch) ||
    REMOTE_RUNTIME_SELECTOR_ENV_KEYS.some((key) => process.env[key])
  ) {
    throw new Error('plain_text_qa_local_sender_required')
  }
  const runtime = new RuntimeClient(undefined, 8_000, null, null)
  const sender = `orca_session_id:${agentSessionId}`

  async function readHostBots() {
    const [rosterRes, listRes] = await Promise.all([
      runtime.call<{ bots: BotRosterEntry[] }>('bots.roster', {
        callerSessionId: agentSessionId,
        allComputers: false
      }),
      runtime.call<{ bots: Bot[]; botsEnabled?: boolean }>('bots.list')
    ])
    const botsById = new Map(listRes.result.bots.map((bot) => [bot.id, bot]))
    const entries: { bot: Bot; roster: BotRosterEntry; entry: PlainTextQaBot }[] = []
    for (const roster of rosterRes.result.bots) {
      if (roster.server) {
        continue
      }
      const bot = botsById.get(roster.id)
      if (!bot) {
        continue
      }
      entries.push({
        bot,
        roster,
        entry: {
          botId: bot.id,
          botName: bot.name,
          agent: bot.agent,
          paused: bot.paused === true || roster.paused === true,
          self: roster.self === true || bot.chatSessionId === agentSessionId,
          ownerOnly: !bot.shareViewer && !bot.shares?.length && !bot.members.length,
          hasHome: roster.chats?.home === true && Boolean(bot.chatSessionId),
          model: sanitizePlainTextModel(bot.launch?.model),
          specialty: roster.specialty?.trim() || null
        }
      })
    }
    return {
      botsEnabled: listRes.result.botsEnabled === true,
      entries
    }
  }

  async function verifyTarget(botId: string, botName: string) {
    const { botsEnabled, entries } = await readHostBots()
    const match = entries.find(({ entry }) => entry.botId === botId)
    if (
      !botsEnabled ||
      !match ||
      match.entry.botName !== botName ||
      match.entry.paused ||
      match.entry.self ||
      !match.entry.ownerOnly ||
      !match.entry.hasHome ||
      !match.bot.chatSessionId ||
      !match.entry.specialty ||
      isPersonalOrPersonaBot(match.entry)
    ) {
      throw new Error('plain_text_qa_target_unverified')
    }
    return { bot: match.bot, homeId: match.bot.chatSessionId }
  }

  async function verifiedMailbox(from: string) {
    const { result } = await runtime.call<{ dispatch: { id: string; assigneeHandle: string } }>(
      'orchestration.workerShow',
      { dispatch }
    )
    if (result.dispatch.id !== dispatch || result.dispatch.assigneeHandle !== from) {
      throw new Error('plain_text_qa_dispatch_mismatch')
    }
    return `dispatch:${dispatch}`
  }

  function validateSentMessage(
    raw: unknown,
    expected: { requestId: string; homeId: string; question?: string }
  ): CarrierMail {
    const { message } = z.object({ message: carrierMail }).parse(raw)
    const expectedSubject = plainTextSubject(expected.requestId)
    if (
      message.subject !== expectedSubject ||
      message.type !== 'question' ||
      message.from_handle !== senderHandle ||
      (parseOrcaSessionAddress(message.to_handle) !== expected.homeId &&
        !/^run:[a-z0-9_-]+$/i.test(message.to_handle)) ||
      !message.body?.includes(`[${expected.requestId}]`) ||
      (expected.question !== undefined && !message.body.includes(`问题：${expected.question}`))
    ) {
      throw new Error('plain_text_qa_carrier_receipt_mismatch')
    }
    return message
  }

  return {
    async catalog() {
      const { botsEnabled, entries } = await readHostBots()
      return PlainTextQaCatalogResult.parse({
        mode: PLAIN_TEXT_QA_MODE,
        botsEnabled,
        riskDisclosure: PLAIN_TEXT_QA_RISK_DISCLOSURE,
        bots: entries.map(({ entry }) => entry)
      })
    },
    async prepare(input: PlainTextQaSubmitInput) {
      if (plainTextSafetyRefusal(input.question)) {
        throw new Error('plain_text_qa_safety_refused')
      }
      await verifiedMailbox(senderHandle)
      const { bot, homeId } = await verifyTarget(input.botId, input.botName)
      const orchestrationRequestId = randomUUID()
      const subject = plainTextSubject(input.requestId)
      const body = plainTextQuestionBody(input.requestId, input.question)
      return {
        homeId,
        orchestrationRequestId,
        send: async (): Promise<PlainTextQaSettledBody | undefined> => {
          await verifyTarget(input.botId, input.botName)
          const { stdout } = await runCli(
            resolveOrchestrationCliExecutable(),
            [
              'orchestration',
              'send',
              '--from',
              sender,
              '--to',
              `bot:${bot.name}`,
              '--chat',
              homeId,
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
          const message = validateSentMessage(
            z.object({ result: z.unknown() }).parse(JSON.parse(stdout)).result,
            { requestId: input.requestId, homeId, question: input.question }
          )
          return { requestId: input.requestId, state: 'sent', messageId: message.id }
        }
      }
    },
    async recover(record: PlainTextLedgerRecord) {
      const { result: state } = await runtime.call<OrchestrationMutationRequestShowResult>(
        'orchestration.requestShow',
        { request: record.orchestrationRequestId }
      )
      if (
        state.requestId !== record.orchestrationRequestId ||
        state.state !== 'completed' ||
        state.method !== 'orchestration.send'
      ) {
        return undefined
      }
      const message = validateSentMessage(state.receipt, {
        requestId: record.requestId,
        homeId: record.homeId
      })
      if ('messageId' in record.receipt && record.receipt.messageId !== message.id) {
        throw new Error('plain_text_qa_original_message_mismatch')
      }
      const sent = {
        requestId: record.requestId,
        state: 'sent',
        messageId: message.id
      } as const
      const terminal = await verifiedMailbox(message.from_handle)
      const { result: inbox } = await runtime.call<{ messages: unknown[] }>('orchestration.inbox', {
        terminal,
        limit: 40
      })
      const reply = matchingPlainTextReply(inbox.messages, message.id, record.homeId, terminal)
      return reply ? { ...sent, ...reply, state: 'answered' } : sent
    }
  }
}
