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
import { readAssignmentIntent, type AssignmentIntent } from './assistant-assignment-intent'

export type GraphPlan =
  | {
      kind: 'ready'
      mode?: 'public-project-readonly' | 'plain-text-home-qa'
      riskDisclosure?: string
      graph: TaskGraph
      excluded: readonly BotExclusion[]
      intent: AssignmentIntent
      adviceOnly: boolean
    }
  | { kind: 'refused'; reason: string; excluded: readonly BotExclusion[] }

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
  assignment?: AssignmentIntent
  previousGoal?: string
}): GraphPlan {
  const requirement = input.requirement ?? { permission: 'read-only', budget: 1 }
  const adviceOnly =
    /(?:仅(?:作|给|要)?建议|只(?:要|给|作)建议|别执行|不要执行|暂不(?:执行|派工)|不要派工)/u.test(
      input.utterance
    )
  const { eligible, excluded } = eligibleBots(input.capabilities, requirement)
  const {
    words: rest,
    intent,
    error
  } = readAssignmentIntent(
    input.utterance,
    input.capabilities,
    input.assignment ?? { excludedBotIds: [] }
  )
  const refuse = (reason: string): GraphPlan => ({ kind: 'refused', reason, excluded })
  if (error) {
    return refuse(error)
  }
  const words = rest || input.previousGoal || ''
  const clauses = splitClauses(words)
  if (clauses.some((clause) => outwardClause.test(clause.text))) {
    return refuse('任务包含对外或写入动作，超出只读范围。')
  }
  const byId = new Map(eligible.map((bot) => [bot.botId, bot]))
  const pinned = intent.botId ? byId.get(intent.botId) : undefined
  if (intent.botId && !pinned) {
    const why = excluded.find(({ botId }) => botId === intent.botId)?.reason
    return refuse(why ? `指定的 Bot 不可用：${why}` : '指定的 Bot 已不可用。')
  }
  const selectedProject = requirement.projectId ?? pinned?.projectId
  const allowedScope = input.scope.filter(({ item, agent, model }) => {
    const bot = byId.get(item.owner.botId)
    return (
      !!bot &&
      !!bot.model &&
      bot.model === model &&
      bot.agent === agent &&
      item.chat.kind === 'home' &&
      !intent.excludedBotIds.includes(bot.botId) &&
      (!selectedProject || bot.projectId === selectedProject) &&
      (!pinned || bot.botId === pinned.botId)
    )
  })
  if (allowedScope.length === 0) {
    return refuse(
      pinned ? '指定的 Bot 缺少可核对的模型或可用事项。' : '无法核对可用项目 Bot、模型或事项。'
    )
  }
  const duties = new Map(eligible.map((bot) => [bot.botId, bot.duties ?? []]))
  const rank = (text: string, scope: readonly Target[]) =>
    chooseAssistantRoute(text, scope, input.stats ?? [], input.learning ?? [], {
      automatic: true,
      duties
    })
  const projects = new Set(allowedScope.map(({ item }) => byId.get(item.owner.botId)?.projectId))
  let project = selectedProject
  if (!project && projects.size > 1) {
    const candidates = rank(words, allowedScope).candidates
    const relevance = Math.max(0, ...candidates.map((candidate) => candidate.relevance))
    const matching = new Set(
      candidates
        .filter((candidate) => candidate.relevance === relevance)
        .map((candidate) => byId.get(candidate.botId)?.projectId)
    )
    if (relevance === 0 || matching.size !== 1) {
      return refuse('有多个项目符合条件，请补充项目范围。')
    }
    project = [...matching][0]
  }
  const projectScope = allowedScope.filter(
    ({ item }) => !project || byId.get(item.owner.botId)?.projectId === project
  )
  if (!selectedProject && projects.size > 1) {
    for (const clause of clauses) {
      const bestHere = Math.max(
        0,
        ...rank(clause.text, projectScope).candidates.map(({ relevance }) => relevance)
      )
      if (
        rank(clause.text, allowedScope).candidates.some(({ relevance }) => relevance > bestHere)
      ) {
        return refuse('子任务涉及不同项目，请明确本次项目范围。')
      }
    }
  }
  const bestItems = clauses.map(({ text }) => {
    const best = rank(text, projectScope)
    return best.kind === 'selected' ? best.targets[0]?.item.uid : undefined
  })
  const singleItem = bestItems.every((id) => id !== undefined && id === bestItems[0])
    ? bestItems[0]
    : undefined
  const allocated = new Map<string, number>()
  const result = composeTaskGraph({
    graphId: input.graphId,
    revision: input.revision,
    now: input.now,
    utterance: words,
    requirement,
    budgetCap: input.budgetCap ?? Math.max(1, clauses.length),
    maxParallel: input.maxParallel,
    assign: (clause: Clause) => {
      const funded = projectScope.filter(({ item }) => {
        if (singleItem && allocated.size > 0) {
          return item.uid === singleItem
        }
        const bot = byId.get(item.owner.botId)!
        return !botExclusion(bot, {
          ...requirement,
          budget: requirement.budget + (allocated.get(bot.botId) ?? 0)
        })
      })
      const route = rank(clause.text, funded)
      if (route.kind !== 'selected') {
        return { kind: 'unresolved', reason: '可用 Bot 的剩余额度不足或没有可执行事项。' }
      }
      const capability = byId.get(route.botId)!
      const target = route.targets[0]!
      if (!target.model) {
        return { kind: 'unresolved', reason: '候选模型未明确' }
      }
      allocated.set(route.botId, (allocated.get(route.botId) ?? 0) + requirement.budget)
      return {
        kind: 'assigned',
        botId: capability.botId,
        botName: capability.botName,
        agent: capability.agent,
        model: target.model,
        evidenceUid: target.item.uid,
        evidenceTitle: target.item.title,
        projectId: capability.projectId,
        routeReason: pinned ? '本次明确指定。' : route.reason
      }
    }
  })
  if (result.kind === 'invalid') {
    return refuse(result.reason)
  }
  const { graph } = result
  const first = graph.subtasks[0]!
  if (graph.subtasks.every((subtask) => subtask.evidenceUid === first.evidenceUid)) {
    const combined = graph.subtasks.map(({ goal }) => goal).join('；')
    if (combined.length > 500 || first.budget > graph.budgetCap) {
      return refuse('目标过长或超出本次任务预算。')
    }
    return {
      kind: 'ready',
      graph: { ...graph, subtasks: [{ ...first, goal: combined }] },
      excluded,
      intent,
      adviceOnly
    }
  }
  if (graph.subtasks.reduce((total, subtask) => total + subtask.budget, 0) > graph.budgetCap) {
    return refuse('超出本次任务预算。')
  }
  const lastByItem = new Map<string, string>()
  const subtasks = graph.subtasks.map((subtask) => {
    const last = lastByItem.get(subtask.evidenceUid)
    lastByItem.set(subtask.evidenceUid, subtask.id)
    return last ? { ...subtask, dependsOn: [...new Set([...subtask.dependsOn, last])] } : subtask
  })
  return { kind: 'ready', graph: { ...graph, subtasks }, excluded, intent, adviceOnly }
}
