import {
  PLAIN_TEXT_QA_EVIDENCE_TITLE,
  PLAIN_TEXT_QA_EVIDENCE_UID,
  PLAIN_TEXT_QA_MAX_BOTS,
  PLAIN_TEXT_QA_MODE,
  PLAIN_TEXT_QA_RISK_DISCLOSURE,
  plainTextSafetyRefusal,
  type PlainTextQaBot,
  type PlainTextQaCatalog
} from '../../../src/shared/rpc-contract/speech/plain-text-qa'
import { readAssignmentIntent, type AssignmentIntent } from './assistant-assignment-intent'
import type { GraphPlan } from './assistant-graph-plan'
import type { BotExclusion } from './bot-capability'
import { plainTextBotExclusion, scorePlainTextCandidate } from './plain-text-routing'
import { composeTaskGraph, splitClauses, type Clause } from './task-graph'

export { plainTextBotExclusion } from './plain-text-routing'

export function planPlainTextGraph(input: {
  graphId: string
  revision: number
  now: number
  utterance: string
  catalog: PlainTextQaCatalog
  assignment?: AssignmentIntent
  previousGoal?: string
  maxBots?: number
}): GraphPlan {
  const maxBots = Math.max(
    1,
    Math.min(input.maxBots ?? PLAIN_TEXT_QA_MAX_BOTS, PLAIN_TEXT_QA_MAX_BOTS)
  )
  const excluded: BotExclusion[] = []
  const eligible: PlainTextQaBot[] = []
  for (const bot of input.catalog.bots) {
    const reason = plainTextBotExclusion(bot)
    if (reason) {
      excluded.push({ botId: bot.botId, botName: bot.botName, reason })
    } else {
      eligible.push(bot)
    }
  }
  const refuse = (reason: string): GraphPlan => ({ kind: 'refused', reason, excluded })
  if (!input.catalog.botsEnabled) {
    return refuse('宿主未启用 Bot，无法执行普通文本问答。')
  }
  const adviceOnly =
    /(?:仅(?:作|给|要)?建议|只(?:要|给|作)建议|别执行|不要执行|暂不(?:执行|派工)|不要派工)/u.test(
      input.utterance
    )
  const {
    words: rest,
    intent,
    error
  } = readAssignmentIntent(
    input.utterance,
    input.catalog.bots,
    input.assignment ?? { excludedBotIds: [] }
  )
  if (error) {
    return refuse(error)
  }
  const words = rest || input.previousGoal || ''
  const safetyRefusal = plainTextSafetyRefusal(words)
  if (safetyRefusal) {
    return refuse(safetyRefusal)
  }
  const clauses = splitClauses(words)
  if (clauses.length === 0) {
    return refuse('没有可执行的目标。')
  }
  for (const clause of clauses) {
    const clauseRefusal = plainTextSafetyRefusal(clause.text)
    if (clauseRefusal) {
      return refuse(clauseRefusal)
    }
  }
  const byId = new Map(eligible.map((bot) => [bot.botId, bot]))
  const pinned = intent.botId ? byId.get(intent.botId) : undefined
  if (intent.botId && !pinned) {
    const why = excluded.find(({ botId }) => botId === intent.botId)?.reason
    return refuse(why ? `指定的 Bot 不可用：${why}` : '指定的 Bot 不可用。')
  }
  const candidates = pinned
    ? [pinned]
    : eligible.filter((bot) => !intent.excludedBotIds.includes(bot.botId))
  if (candidates.length === 0) {
    return refuse('没有可用的专业 Bot。')
  }
  const result = composeTaskGraph({
    graphId: input.graphId,
    revision: input.revision,
    now: input.now,
    utterance: words,
    requirement: { permission: 'read-only', budget: 1 },
    budgetCap: maxBots,
    maxParallel: maxBots,
    assign: (clause: Clause) => {
      if (pinned) {
        return {
          kind: 'assigned',
          botId: pinned.botId,
          botName: pinned.botName,
          agent: pinned.agent,
          model: pinned.model ?? '未明确（按常规 Home 配置）',
          evidenceUid: PLAIN_TEXT_QA_EVIDENCE_UID,
          evidenceTitle: PLAIN_TEXT_QA_EVIDENCE_TITLE,
          projectId: '',
          scope: PLAIN_TEXT_QA_MODE,
          routeReason: '本次明确指定。'
        }
      }
      const ranked = candidates
        .map((bot) => scorePlainTextCandidate(clause.text, bot))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score || a.bot.botId.localeCompare(b.bot.botId))
      const top = ranked[0]
      if (!top) {
        return {
          kind: 'unresolved',
          reason: '没有职责匹配的可用专业 Bot，已拒绝触达无关角色'
        }
      }
      const tied = ranked.filter((entry) => entry.score === top.score).length > 1
      return {
        kind: 'assigned',
        botId: top.bot.botId,
        botName: top.bot.botName,
        agent: top.bot.agent,
        model: top.bot.model ?? '未明确（按常规 Home 配置）',
        evidenceUid: PLAIN_TEXT_QA_EVIDENCE_UID,
        evidenceTitle: PLAIN_TEXT_QA_EVIDENCE_TITLE,
        projectId: '',
        scope: PLAIN_TEXT_QA_MODE,
        routeReason: `已选 ${top.bot.botName}，${top.reason}${
          tied ? '。同分按稳定的 Bot 标识排序' : '。未按在线顺序选取'
        }`
      }
    }
  })
  if (result.kind === 'invalid') {
    return refuse(result.reason)
  }
  const mergedByBot = new Map<string, (typeof result.graph.subtasks)[number]>()
  const mergedOrder: string[] = []
  for (const subtask of result.graph.subtasks) {
    const existing = mergedByBot.get(subtask.botId)
    if (!existing) {
      mergedByBot.set(subtask.botId, subtask)
      mergedOrder.push(subtask.botId)
      continue
    }
    const combinedGoal = `${existing.goal}；${subtask.goal}`
    if (combinedGoal.length > 500) {
      return refuse('合并给同一 Bot 的问题过长，请精简后再试。')
    }
    mergedByBot.set(subtask.botId, {
      ...existing,
      goal: combinedGoal,
      dependsOn: [
        ...new Set([
          ...existing.dependsOn,
          ...subtask.dependsOn.filter((dep) => dep !== existing.id)
        ])
      ]
    })
  }
  if (mergedOrder.length > maxBots) {
    return refuse(`超出本轮最多 ${maxBots} 名专业 Bot 的投递上限。`)
  }
  const kept = mergedOrder.map((botId, index) => ({
    ...mergedByBot.get(botId)!,
    id: `s${index + 1}`
  }))
  const idMap = new Map(
    mergedOrder.map((botId, index) => [mergedByBot.get(botId)!.id, `s${index + 1}`])
  )
  const subtasks = kept.map((subtask) => ({
    ...subtask,
    dependsOn: subtask.dependsOn
      .map((dep) => idMap.get(dep))
      .filter((dep): dep is string => !!dep && dep !== subtask.id)
  }))
  return {
    kind: 'ready',
    mode: PLAIN_TEXT_QA_MODE,
    riskDisclosure: input.catalog.riskDisclosure || PLAIN_TEXT_QA_RISK_DISCLOSURE,
    graph: {
      ...result.graph,
      budgetCap: subtasks.length,
      maxParallel: Math.min(maxBots, subtasks.length),
      subtasks
    },
    excluded,
    intent,
    adviceOnly
  }
}
