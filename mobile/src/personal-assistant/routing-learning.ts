import type { AssistantPlan } from './assistant-plan-types'
import type { AssistantReceipt } from './assistant-service'
import type { PortableMemory, RoutingStat } from './native-assistant-policy'

const maxStats = 200

function category(plan: Pick<AssistantPlan, 'goal'>) {
  const text = plan.goal.toLowerCase()
  if (/(清单|核对|验收|检查)/.test(text)) {
    return 'checklist'
  }
  if (/(摘要|总结|整理|汇总)/.test(text)) {
    return 'summary'
  }
  if (/(发|发送|外发|提交)/.test(text)) {
    return 'external'
  }
  return 'other'
}

function project(plan: AssistantPlan) {
  const reference = plan.references[0]
  return reference?.uid.slice(0, 80) || 'unknown'
}

/** Update only terminal observations. Request ids make repeated polls idempotent. */
export function recordRoutingOutcome(
  memory: PortableMemory,
  plan: AssistantPlan,
  receipt: Pick<AssistantReceipt, 'requestId' | 'state'>
): PortableMemory {
  if (memory.confirmed_preferences['learning.enabled'] === 'false') {
    return memory
  }
  if (!['succeeded', 'failed', 'canceled'].includes(receipt.state)) {
    return memory
  }
  const botId = plan.candidate_bot.id
  const key = [project(plan), category(plan), botId].join('|')
  const stats = [...(memory.routing_stats ?? [])]
  const index = stats.findIndex(
    (value) => [value.project, value.category, value.botId].join('|') === key
  )
  const previous: RoutingStat =
    index !== -1
      ? stats[index]!
      : {
          project: project(plan),
          category: category(plan),
          botId,
          successes: 0,
          failures: 0,
          reworks: 0,
          lastUsed: 0,
          requests: []
        }
  const requests = previous.requests ?? []
  if (requests.includes(receipt.requestId)) {
    return memory
  }
  const next: RoutingStat = {
    ...previous,
    successes: previous.successes + (receipt.state === 'succeeded' ? 1 : 0),
    failures:
      previous.failures + (receipt.state === 'failed' || receipt.state === 'canceled' ? 1 : 0),
    reworks: previous.reworks + (plan.revision > 1 ? 1 : 0),
    lastUsed: Date.now(),
    requests: [...requests, receipt.requestId].slice(-20)
  }
  if (index !== -1) {
    stats[index] = next
  } else {
    stats.push(next)
  }
  return { ...memory, routing_stats: stats.slice(-maxStats) }
}

export function recordRoutingRework(
  memory: PortableMemory,
  plan: AssistantPlan,
  requestId: string
): PortableMemory {
  if (memory.confirmed_preferences['learning.enabled'] === 'false') {
    return memory
  }
  const key = [project(plan), category(plan), plan.candidate_bot.id].join('|')
  const stats = [...(memory.routing_stats ?? [])]
  const index = stats.findIndex(
    (value) => [value.project, value.category, value.botId].join('|') === key
  )
  const previous =
    index !== -1
      ? stats[index]!
      : {
          project: project(plan),
          category: category(plan),
          botId: plan.candidate_bot.id,
          successes: 0,
          failures: 0,
          reworks: 0,
          lastUsed: 0,
          requests: []
        }
  if ((previous.requests ?? []).includes(requestId)) {
    return memory
  }
  const next = {
    ...previous,
    reworks: previous.reworks + 1,
    lastUsed: Date.now(),
    requests: [...(previous.requests ?? []), requestId].slice(-20)
  }
  if (index !== -1) {
    stats[index] = next
  } else {
    stats.push(next)
  }
  return { ...memory, routing_stats: stats.slice(-maxStats) }
}

export function routingSummary(memory: PortableMemory) {
  const stats = memory.routing_stats ?? []
  return stats.length
    ? stats
        .map(
          (item) =>
            item.project +
            ' / ' +
            item.category +
            ' · ' +
            item.botId +
            ' 成功 ' +
            item.successes +
            ' 次，失败 ' +
            item.failures +
            ' 次'
        )
        .join('\n')
    : '暂无已核验的路由记录'
}
