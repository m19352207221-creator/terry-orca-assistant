import type { z } from 'zod'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../../../shared/agent-session/agent-session-attachments'
import { botItemEventId, parseBotItemEventId } from '../../../../shared/bots/bot-items'
import { BotItemsOwnerComment } from '../../../../shared/rpc-contract/bots-items-params'
import { admitAssistantDispatch } from '../../../bots/assistant-dispatch-admission'
import { ASSISTANT_DISPATCH_MANIFEST_MAX_AGE_MS } from '../../../../shared/assistant-dispatch/assistant-dispatch-contract'
import {
  assistantDispatchLegacyLedgerAbsent,
  readAssistantDispatchManifest
} from '../../../bots/assistant-dispatch-manifest'
import { assistantDispatchAuthority } from './bots-assistant-dispatch-authority'
import { BotItemError } from '../../../bots/bot-item-error'
import { admitBotItemCommentAttachments } from '../../../bots/bot-item-comment-attachments'
import { rememberAdmittedCommentClaim } from '../../../bots/bot-item-comment-admitted-claims'
import type { BotItemOwnerActor } from '../../../bots/bot-items-input'
import type { BotItemsRemote } from '../../../bots/bot-items-ops'
import type { BotItemRecord } from '../../../bots/bot-items-schema'
import { botMailSession } from '../../../bots/bot-mail-chat'
import {
  getAgentSessionAttachmentClaimer,
  getAgentSessionAttachmentStore
} from '../../../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { defineMethod, type RpcContext } from '../core'
import { SHARE_BY_BOT } from '../../../../shared/bots/bot-share-rpc-methods'
import { assertItemsOfBot, ownerActor } from './bots-items-owner-person'
import { resolveItem } from './bots-items-write-support'

export const BOT_ITEM_OWNER_COMMENT_METHOD = defineMethod({
  name: 'bots.items.owner.comment',
  permission: 'workspace',
  share: SHARE_BY_BOT,
  params: BotItemsOwnerComment,
  handler: async (params, context) => {
    const actor = ownerActor(context)
    const { botItems } = context.runtime
    const store = botItems.store()
    const item = await resolveItem(store, params.item)
    assertItemsOfBot(params.botId, [item])
    const eventId = params.assistantGuard?.dispatch
      ? await postAssistantDispatch(store, item, params, context, actor)
      : await postOwnerComment(store, item, params, context, actor)
    botItems.changed([item])
    // The comment is stored and its mail owed: the reply never waits on the chat taking it.
    void botItems
      .sendOwedMail()
      .catch((error: unknown) => console.warn('[bots] items: mailing a comment failed', error))
    return { eventId: eventId === null ? null : botItemEventId(eventId) }
  }
})

async function postAssistantDispatch(
  store: BotItemsRemote,
  item: BotItemRecord,
  params: z.output<typeof BotItemsOwnerComment>,
  context: RpcContext,
  actor: BotItemOwnerActor
): Promise<number | null> {
  const guard = params.assistantGuard
  const dispatch = guard?.dispatch
  const [manifest, legacyLedgerAbsent] = await Promise.all([
    readAssistantDispatchManifest(),
    assistantDispatchLegacyLedgerAbsent()
  ])
  const bot = context.runtime.bots.list().find(({ id }) => id === item.ownerBotId)
  if (
    !guard ||
    !dispatch ||
    dispatch.requestId !== params.requestId ||
    !bot ||
    !context.runtime.bots.enabled() ||
    guard.botId !== bot.id ||
    bot.agent !== (dispatch.agent ?? 'codex') ||
    bot.launch?.model !== guard.model ||
    !params.plain ||
    item.source.kind !== 'home' ||
    bot.chatSessionId !== item.chatId ||
    item.actsForAccounts?.length ||
    params.images?.length ||
    params.skills?.length ||
    params.questionId ||
    params.skipped?.length ||
    params.text.toLowerCase().includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME)
  ) {
    throw new BotItemError('item_changed', 'Assistant dispatch target or request is outside scope.')
  }
  const admission = admitAssistantDispatch({
    authority: assistantDispatchAuthority(context, bot, legacyLedgerAbsent),
    manifest,
    request: dispatch,
    now: Date.now(),
    spent: 0 // The item transaction checks actual spend under its write lock.
  })
  if (!admission.ok) {
    throw new BotItemError(
      'not_owner',
      `Assistant dispatch refused (${admission.refusal.code}): ${admission.refusal.message}`
    )
  }
  const { eventId } = await store.ownerComment(
    item.uid,
    params.text,
    actor,
    [],
    undefined,
    dispatch.requestId,
    undefined,
    true,
    [],
    [],
    undefined,
    {
      botId: guard.botId,
      version: guard.version,
      replaces: guard.replaces,
      reservation: {
        projectId: dispatch.projectId,
        budget: dispatch.budget,
        remaining: admission.contract.budgetLimit - admission.contract.budgetUsed,
        expiresAt: admission.contract.updatedAt + ASSISTANT_DISPATCH_MANIFEST_MAX_AGE_MS
      }
    }
  )
  return eventId
}

async function postOwnerComment(
  store: BotItemsRemote,
  item: BotItemRecord,
  params: z.output<typeof BotItemsOwnerComment>,
  { runtime, caller }: RpcContext,
  actor: BotItemOwnerActor
): Promise<number | null> {
  const hasAttachments =
    params.images?.length || params.text.includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME)
  const requestId = params.requestId
  const posted = () => (requestId ? store.ownerCommentByRequest(item.uid, requestId) : null)
  // A reply may have committed before the response was lost. Its uploads need not still exist.
  const replay = hasAttachments ? await posted() : null
  if (replay !== null) {
    return replay
  }
  if (hasAttachments) {
    await runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
  }
  const attached = await admitBotItemCommentAttachments(
    {
      store: getAgentSessionAttachmentStore(),
      local: caller?.kind === 'desktop',
      claim: getAgentSessionAttachmentClaimer(),
      chat: async () => {
        const bot = runtime.bots.list().find((entry) => entry.id === item.ownerBotId)
        return bot
          ? { sessionId: await botMailSession(runtime, bot, item.chatId), title: null }
          : null
      }
    },
    params.text,
    params.images ?? []
  ).catch(async (error: unknown) => {
    // A concurrent retry can have committed while admission was in flight.
    const prior = await posted()
    if (prior === null) {
      throw error
    }
    return prior
  })
  if (typeof attached === 'number') {
    return attached
  }
  if (params.assistantGuard) {
    const bot = runtime.bots.list().find((b) => b.id === item.ownerBotId)
    if (
      !bot ||
      bot.paused ||
      bot.agent !== 'codex' ||
      bot.chatSessionId !== item.chatId ||
      bot.launch?.model !== params.assistantGuard.model ||
      !params.plain ||
      !requestId ||
      hasAttachments ||
      params.skills?.length
    ) {
      throw new Error('assistant_target_changed')
    }
  }
  const outcome = await store.ownerComment(
    item.uid,
    attached.text,
    actor,
    attached.images,
    undefined,
    requestId,
    params.questionId === undefined ? undefined : (parseBotItemEventId(params.questionId) ?? -1),
    params.plain === true,
    params.skills,
    params.skipped,
    undefined,
    params.assistantGuard
  )
  if (attached.claimed && outcome.eventId !== null) {
    rememberAdmittedCommentClaim(store, outcome.eventId, attached.claimed)
  }
  return outcome.eventId
}
