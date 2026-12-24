import { randomUUID } from 'node:crypto'
import { readGraphDirectory } from '../../mobile/src/personal-assistant/assistant-graph-directory-read'
import { planTaskGraph } from '../../mobile/src/personal-assistant/assistant-graph-plan'
import type { UnvalidatedRpcRequestPort } from '../../mobile/src/transport/rpc/unvalidated-rpc-request-port'
import { RuntimeClient } from '../cli/runtime/client'
import type { Bot } from '../shared/bot-types'
import { readAssistantDispatchContract } from '../shared/assistant-dispatch/assistant-dispatch-contract'

export async function readProjectRoutingPreflight(phone: UnvalidatedRpcRequestPort) {
  const installed = new RuntimeClient(undefined, 5_000, null, null)
  const { result } = await installed.call<{ bots: Bot[]; botsEnabled?: boolean }>('bots.list')
  const localProjectBots = result.bots.filter(
    (bot) =>
      bot.projectId &&
      bot.chatSessionId &&
      !bot.paused &&
      !bot.shareViewer &&
      !bot.shares?.length &&
      !bot.members.length
  )
  const directory = await readGraphDirectory(phone)
  const plan = planTaskGraph({
    graphId: randomUUID(),
    revision: 1,
    now: Date.now(),
    utterance:
      '请给手机助理的任务进度页拟一版按钮和状态文案，再独立列出断网重连后防重复交付的验收用例，合并给我',
    scope: directory.kind === 'ready' ? directory.scope : [],
    capabilities: directory.kind === 'ready' ? directory.capabilities : []
  })
  return {
    transport: 'paired-mobile-loopback',
    installedCatalog: {
      enabled: result.botsEnabled === true,
      activeOwnerProjectBots: localProjectBots.length,
      advertisedContracts: localProjectBots.filter(
        (bot) => readAssistantDispatchContract(bot).version !== null
      ).length
    },
    forkCatalog: {
      advertisedContracts:
        directory.kind === 'ready'
          ? directory.capabilities.filter(({ contractVersion }) => contractVersion !== null).length
          : 0,
      gate: directory.kind === 'blocked' ? directory.reason : 'catalog-available'
    },
    planning: plan.kind,
    submissions: 0
  }
}
