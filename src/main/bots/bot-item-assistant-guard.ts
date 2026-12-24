import { BotItemError } from './bot-item-error'
import type { BotItemRecord } from './bot-items-schema'
import type { AssistantDispatchReservation } from './assistant-dispatch-receipts'
export type AssistantGuard = {
  version: number
  botId: string
  replaces?: string
  reservation?: AssistantDispatchReservation
}
export function guardAssistantWrite(
  store: { ownerCommentByRequest(uid: string, id: string): number | null },
  item: BotItemRecord,
  assistantGuard: AssistantGuard | undefined,
  now: number,
  waiting: number | null
) {
  if (!assistantGuard) {
    return
  }
  const revising = assistantGuard.replaces
  if (revising && store.ownerCommentByRequest(item.uid, revising) === null) {
    throw new BotItemError('item_changed', 'Missing original request.')
  }
  if (
    (item.status !== 'planned' && !(revising && item.status === 'working')) ||
    item.version !== assistantGuard.version ||
    item.ownerBotId !== assistantGuard.botId ||
    item.assigneeKind === 'owner' ||
    item.waitEvent !== null ||
    !!item.actsForAccounts?.length ||
    (item.snoozedUntil !== null && item.snoozedUntil > now) ||
    item.lastActivityAt < now - 14 * 86400000 ||
    waiting !== null
  ) {
    throw new BotItemError('item_changed', 'Assistant scope changed. Review the item again.')
  }
}
