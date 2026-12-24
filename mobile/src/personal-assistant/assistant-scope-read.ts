import { readBotItems } from '../bots/items/bot-item-operations'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { HomeBotRow } from '../home/bots/home-bot-rows'
import { availableWork } from './native-assistant-policy'
import type { Target } from './call-plan'

type Row = Extract<HomeBotRow, { kind: 'bot' }>

/** Each candidate Bot's own open items in its home chat, and whether that read worked at all. */
export async function readScopeCandidates(
  client: Pick<RpcClient, 'sendRequest'>,
  candidates: readonly Pick<Row, 'bot'>[]
): Promise<{ targets: Target[]; readable: boolean }[]> {
  return Promise.all(
    candidates.map(async (row) => {
      const result = await readBotItems(client, row.bot.id, {
        closedOnly: false,
        chatIds: [row.bot.chatSessionId!]
      })
      if (result.kind !== 'read') {
        return { targets: [] as Target[], readable: false }
      }
      return {
        readable: true,
        targets: result.value.items
          .filter(
            (i) =>
              i.owner.botId === row.bot.id &&
              i.chat.id === row.bot.chatSessionId &&
              availableWork(i)
          )
          .map((item) => ({
            item,
            bot: row.bot.name,
            model: row.bot.launch?.model ?? null,
            agent: row.bot.agent
          }))
      }
    })
  )
}
