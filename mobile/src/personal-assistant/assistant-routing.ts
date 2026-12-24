import type { Target } from './call-plan'
import type { RoutingStat } from './native-assistant-policy'
import { learningBasis, learningScore, type LearningEntry } from './routing-feedback'

export type RoutingCandidate = {
  botId: string
  botName: string
  target: Target
  score: number
  relevance: number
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
  learning: readonly LearningEntry[],
  role: readonly string[]
) {
  const requested = terms(words)
  const haystack = [target.item.title, target.bot, target.agent].join(' ')
  const matched = requested.filter((term) => matches(term, haystack))
  const duties = role.filter((term) => matches(term, words))
  const relevance = (matched.length + duties.length * 3) * 10
  const scope = {
    project: target.item.uid,
    category: routeCategory(words),
    botId: target.item.owner.botId
  }
  return {
    score:
      relevance +
      Math.max(-5, Math.min(5, statFor(stats, target, words))) +
      learningScore(learning, scope),
    matched,
    duties,
    relevance,
    basis: learningBasis(learning, scope).map(
      (entry) =>
        `${entry.source === 'user-correction' ? '明确纠正' : '终态回执'} ${new Date(entry.at)
          .toISOString()
          .slice(0, 10)} · ${entry.note}`
    )
  }
}

/**
 * Rank only allowed targets. Automatic graph routing resolves ties within one project.
 */
export function chooseAssistantRoute(
  words: string,
  targets: readonly Target[],
  stats: readonly RoutingStat[] = [],
  learning: readonly LearningEntry[] = [],
  options: {
    automatic?: boolean
    duties?: ReadonlyMap<string, readonly string[]>
  } = {}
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
        .map((target) => ({
          target,
          ...candidateScore(words, target, stats, learning, options.duties?.get(botId) ?? [])
        }))
        .sort((a, b) => b.score - a.score || a.target.item.uid.localeCompare(b.target.item.uid))
      const best = ranked[0]!
      const matched = [...new Set([...best.duties, ...best.matched])].join('、')
      return {
        botId,
        botName: best.target.bot,
        target: best.target,
        score: best.score,
        relevance: best.relevance,
        reason: matched ? `职责或事项匹配 ${matched}` : '项目内合格候选',
        basis: best.basis
      }
    })
    .sort((a, b) => b.score - a.score || a.botId.localeCompare(b.botId))
  if (!candidates.length) {
    return { kind: 'none', candidates, reason: '没有允许协同且可执行的候选 Bot' }
  }
  const top = candidates[0]!
  const tie = candidates.filter((candidate) => candidate.score === top.score)
  if (tie.length > 1 && !options.automatic) {
    return { kind: 'ambiguous', candidates, reason: '多个候选 Bot 匹配度相同，请补充目标或项目' }
  }
  const selected = grouped
    .get(top.botId)!
    .slice()
    .sort((a, b) => {
      const role = options.duties?.get(top.botId) ?? []
      const aScore = candidateScore(words, a, stats, learning, role).score
      const bScore = candidateScore(words, b, stats, learning, role).score
      return bScore - aScore || a.item.uid.localeCompare(b.item.uid)
    })
  return {
    kind: 'selected',
    botId: top.botId,
    targets: selected,
    candidates,
    reason: `已选 ${top.botName}，${
      top.reason
    }${tie.length > 1 ? '。同分按稳定的 Bot 标识排序' : '。未按在线顺序选取'}`
  }
}
