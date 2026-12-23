import { botItemHasOpenWork, type BotItem } from './bot-items'

export function availableWork(item: BotItem, now = Date.now()) {
  return (
    item.status === 'planned' &&
    (item.snoozedUntil === null || item.snoozedUntil <= now) &&
    !item.wait &&
    !item.waitingAsk &&
    !item.question &&
    !item.people?.length &&
    item.chat.kind === 'home' &&
    !item.chat.gone &&
    item.assignee?.kind !== 'owner' &&
    item.lastActivityAt >= now - 14 * 86400000 &&
    item.lastActivityAt <= now + 60000 &&
    !botItemHasOpenWork(item) &&
    !/(暂停|已搁置|勿启动|勿恢复|已挂起|\bpaused\b)/i.test(item.title)
  )
}
