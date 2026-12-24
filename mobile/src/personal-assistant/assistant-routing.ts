import type { Target } from './call-plan'
import type { RoutingStat } from './native-assistant-policy'
import { learningBasis, learningScore, type LearningEntry } from './routing-feedback'

export type RoutingCandidate = {
  botId: string
  botName: string
  target: Target
  score: number
  reason: string
  /** The learning entries that moved this candidate's score, for the phone to show. */
  basis: string[]
}

export type RoutingDecision =
  | {
      kind: 'selected'
      botId: string
      targets: Target[]
      candidates: RoutingCandidate[]
      reason: string
    }
  | { kind: 'ambiguous'; candidates: RoutingCandidate[]; reason: string }
  | { kind: 'none'; candidates: RoutingCandidate[]; reason: string }

const stopWords = new Set([
  '给我',
  '帮我',
  '一下',
  '这个',
  '那个',
  '接着',
  '上次',
  '建议',
  '一下子',
  '请先',
  '只要',
  '然后',
  '现在',
  '今天'
])

function terms(text: string) {
  return (text.toLowerCase().match(/[a-z0-9]+|[㐀-鿿]/g) ?? [])
    .filter((term) => !stopWords.has(term))
    .filter((term, index, all) => all.indexOf(term) === index)
}

function matches(need: string, text: string) {
  return text.toLowerCase().includes(need.toLowerCase())
}

export function routeCategory(words: string) {
  const text = words.toLowerCase()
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

function statFor(stats: readonly RoutingStat[], target: Target, words: string) {
  return stats
    .filter(
      (stat) =>
        stat.botId === target.item.owner.botId &&
        stat.project === target.item.uid &&
        stat.category === routeCategory(words)
    )
    .reduce((sum, stat) => sum + stat.successes * 2 - stat.failures - stat.reworks * 0.5, 0)
}

function candidateScore(
  words: string,
  target: Target,
  stats: readonly RoutingStat[],
  learning: readonly LearningEntry[]
) {
  const requested = terms(words)
  const haystack = [target.item.title, target.bot, target.agent].join(' ')
  const matched = requested.filter((term) => matches(term, haystack))
  const scope = {
    project: target.item.uid,
    category: routeCategory(words),
    botId: target.item.owner.botId
  }
  return {
    score:
      matched.length * 10 +
      Math.max(-5, Math.min(5, statFor(stats, target, words))) +
      learningScore(learning, scope),
    matched,
    basis: learningBasis(learning, scope).map(
      (entry) =>
        (entry.source === 'user-correction' ? '明确纠正' : '终态回执') +
        ' ' +
        new Date(entry.at).toISOString().slice(0, 10) +
        ' · ' +
        entry.note
    )
  }
}

/**
 * Pick a Bot using only the current allowed targets. A tie is intentionally
 * ambiguous, so a newly connected Bot cannot win by array order.
 */
export function chooseAssistantRoute(
  words: string,
  targets: readonly Target[],
  stats: readonly RoutingStat[] = [],
  learning: readonly LearningEntry[] = []
): RoutingDecision {
  const grouped = new Map<string, Target[]>()
  for (const target of targets) {
    if (!target.item.owner.botId || !target.item.chat.id || target.item.status !== 'planned') {
      continue
    }
    const list = grouped.get(target.item.owner.botId) ?? []
    list.push(target)
    grouped.set(target.item.owner.botId, list)
  }
  const candidates = [...grouped.entries()]
    .map(([botId, items]) => {
      const ranked = items
        .map((target) => ({ target, ...candidateScore(words, target, stats, learning) }))
        .sort((a, b) => b.score - a.score)
      const best = ranked[0]!
      const matched = best.matched.length ? best.matched.join('、') : '单一可用候选'
      return {
        botId,
        botName: best.target.bot,
        target: best.target,
        score: best.score,
        reason: '命中 ' + matched,
        basis: best.basis
      }
    })
    .sort((a, b) => b.score - a.score || a.botId.localeCompare(b.botId))
  if (!candidates.length) {
    return { kind: 'none', candidates, reason: '没有允许协同且可执行的候选 Bot' }
  }
  const top = candidates[0]!
  const tie = candidates.filter((candidate) => candidate.score === top.score)
  if (tie.length > 1) {
    return { kind: 'ambiguous', candidates, reason: '多个候选 Bot 匹配度相同，请补充目标或项目' }
  }
  const selected = grouped
    .get(top.botId)!
    .slice()
    .sort((a, b) => {
      const aScore = candidateScore(words, a, stats, learning).score
      const bScore = candidateScore(words, b, stats, learning).score
      return bScore - aScore
    })
  return {
    kind: 'selected',
    botId: top.botId,
    targets: selected,
    candidates,
    reason: '已选 ' + top.botName + '，' + top.reason + '。未按在线顺序选取'
  }
}
