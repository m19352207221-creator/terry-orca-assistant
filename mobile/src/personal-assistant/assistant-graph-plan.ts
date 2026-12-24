import {
  botExclusion,
  eligibleBots,
  type BotCapability,
  type BotExclusion,
  type SubtaskRequirement
} from './bot-capability'
import { chooseAssistantRoute } from './assistant-routing'
import {
  composeTaskGraph,
  outwardClause,
  splitClauses,
  type Clause,
  type TaskGraph
} from './task-graph'
import type { Target } from './call-plan'
import type { RoutingStat } from './native-assistant-policy'
import type { LearningEntry } from './routing-feedback'

export type GraphPlan =
  | { kind: 'ready'; graph: TaskGraph; excluded: readonly BotExclusion[] }
  | { kind: 'refused'; reason: string; excluded: readonly BotExclusion[] }

/** Only the subscription the phone already confirmed may take a subtask, as the single-Bot flow requires. */
const confirmedAgent = 'codex'

/**
 * Compose a graph from the confirmed words, the allowed scope and the capability directory.
 * A clause with no unique eligible Bot stops the whole graph: nothing is guessed or picked by order.
 */
export function planTaskGraph(input: {
  graphId: string
  revision: number
  now: number
  utterance: string
  scope: readonly Target[]
  capabilities: readonly BotCapability[]
  stats?: readonly RoutingStat[]
  learning?: readonly LearningEntry[]
  requirement?: SubtaskRequirement
  budgetCap?: number
  maxParallel?: number
}): GraphPlan {
  const requirement = input.requirement ?? { permission: 'read-only', budget: 1 }
  const { excluded } = eligibleBots(input.capabilities, requirement)
  const result = composeTaskGraph({
    graphId: input.graphId,
    revision: input.revision,
    now: input.now,
    utterance: input.utterance,
    requirement,
    budgetCap: input.budgetCap ?? Math.max(1, splitClauses(input.utterance).length),
    maxParallel: input.maxParallel,
    assign: (clause: Clause) => {
      const route = chooseAssistantRoute(
        clause.text,
        input.scope,
        input.stats ?? [],
        input.learning ?? []
      )
      if (route.kind !== 'selected') {
        return { kind: 'unresolved', reason: route.reason }
      }
      const capability = input.capabilities.find((entry) => entry.botId === route.botId)
      if (!capability) {
        return { kind: 'unresolved', reason: '无法核对 Bot 能力' }
      }
      const reason = botExclusion(capability, {
        ...requirement,
        outward: outwardClause.test(clause.text)
      })
      if (reason) {
        return { kind: 'unresolved', reason: '该 Bot 不可用：' + reason }
      }
      if (!capability.model || capability.agent !== confirmedAgent) {
        return { kind: 'unresolved', reason: '候选模型或订阅方式未明确' }
      }
      const target = route.targets[0]!
      return {
        kind: 'assigned',
        botId: capability.botId,
        botName: capability.botName,
        agent: capability.agent,
        model: capability.model,
        evidenceUid: target.item.uid,
        evidenceTitle: target.item.title,
        projectId: capability.projectId
      }
    }
  })
  if (result.kind === 'invalid') {
    return { kind: 'refused', reason: result.reason, excluded }
  }
  return { kind: 'ready', graph: result.graph, excluded }
}
