import { botsListRead } from '../bots/host-bots-operations'
import type { UnvalidatedRpcRequestPort } from '../transport/rpc/unvalidated-rpc-request-port'
import { buildBotCapabilityDirectory } from './assistant-capability-directory'
import { botExclusion, type BotCapability } from './bot-capability'
import type { Target } from './call-plan'
import { readScopeCandidates } from './assistant-scope-read'

export type GraphDirectory =
  | { kind: 'ready'; scope: Target[]; capabilities: BotCapability[] }
  | { kind: 'blocked'; reason: string }

export async function readGraphDirectory(
  client: UnvalidatedRpcRequestPort,
  approved?: ReadonlySet<string>
): Promise<GraphDirectory> {
  const catalog = botsListRead.interpret(
    await botsListRead.request(client, undefined, { failWhenDisconnected: true })
  )
  if (!catalog.accepted) {
    return { kind: 'blocked', reason: '无法从电脑核对项目 Bot 目录。' }
  }
  if (catalog.value.assistantDispatchBlocker) {
    return { kind: 'blocked', reason: '宿主无法核验项目公开权限，已阻止派工。' }
  }
  const listed = catalog.value.bots.map((bot) => ({ bot }))
  const directory = buildBotCapabilityDirectory(listed, new Set(listed.map(({ bot }) => bot.id)))
  const admitted = new Set(
    directory.entries
      .filter((entry) => !botExclusion(entry, { permission: 'read-only', budget: 1 }))
      .map(({ botId }) => botId)
  )
  const candidates = listed.filter(({ bot }) => admitted.has(bot.id))
  if (candidates.length > 32) {
    return { kind: 'blocked', reason: '可用项目范围过大，请先连接并核对近期工作范围。' }
  }
  const lists = await readScopeCandidates(client, candidates)
  const readable = new Set(
    candidates.filter((_, index) => lists[index]?.readable).map((row) => row.bot.id)
  )
  return {
    kind: 'ready',
    scope: lists.flatMap(({ targets }) =>
      targets.filter(({ item }) => !approved || approved.has(item.uid))
    ),
    capabilities: buildBotCapabilityDirectory(listed, readable).entries
  }
}
