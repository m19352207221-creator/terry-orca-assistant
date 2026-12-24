import type { SubtaskRequirement } from './bot-capability'

export type SubtaskSpec = {
  id: string
  botId: string
  botName: string
  agent: string
  model: string
  goal: string
  evidenceUid: string
  evidenceTitle: string
  routeReason?: string
  projectId?: string
  scope?: 'public-project-readonly' | 'plain-text-home-qa'
  permission: 'read-only'
  budget: number
  dependsOn: readonly string[]
  /** Any outward or state-changing effect; the scheduler refuses it without its own confirmation. */
  sideEffect: boolean
}

export type TaskGraph = {
  version: 1
  graphId: string
  revision: number
  createdAt: number
  parentGoal: string
  budgetCap: number
  maxParallel: number
  subtasks: readonly SubtaskSpec[]
}

export const MAX_SUBTASKS = 6
export const MAX_PARALLEL = 2

export type Clause = { text: string; after: number | null }

/** A clause that would act outside the item needs its own confirmation before dispatch. */
export const outwardClause = /(发送|外发|提交|推送|发布|上传|付款|付费|删除|改写|写入)/

const sequential = new Set(['先', '再', '然后', '之后', '接着', '最后'])
const parallel = new Set([
  '再独立',
  '独立',
  '同时',
  '并且',
  '另外',
  '另',
  '以及',
  '还有',
  'independently',
  'in parallel'
])
const marker =
  /(?:^|[，,；;。]\s*)(再独立|独立|先|再|然后|之后|接着|最后|同时|并且|另外|另(?=[列写拟给附补查核整理提供分析])|以及|还有|then\b|independently\b|in parallel\b)\s*/gi
const finalMerge =
  /[，,；;。]\s*(?:(?:最后|然后|再)\s*)?(?:合并|汇总|整合)(?:结果|成果|两项)?(?:给我|发给我|一起交付)?[。！!.\s]*$/u

/** The user's own words decide order: a sequential marker chains, a parallel marker does not. */
export function splitClauses(utterance: string): Clause[] {
  const clauses: Clause[] = []
  let connector: string | null = null
  for (const part of utterance.replace(finalMerge, '').split(marker)) {
    const text = part.trim().replace(/^[，,。.；;、\s]+|[，,。.；;、\s]+$/g, '')
    if (!text) {
      continue
    }
    const token = text.toLowerCase()
    if (sequential.has(token) || parallel.has(token) || token === 'then') {
      connector = token
      continue
    }
    const previous = clauses.length - 1
    const chained = previous >= 0 && (connector === null || !parallel.has(connector))
    clauses.push({ text, after: chained ? previous : null })
  }
  return clauses
}

export type GraphValidation =
  | { kind: 'valid'; graph: TaskGraph }
  | { kind: 'invalid'; reason: string }

export function validateTaskGraph(graph: TaskGraph): GraphValidation {
  if (graph.version !== 1 || !/^[a-zA-Z0-9_-]{8,96}$/.test(graph.graphId)) {
    return { kind: 'invalid', reason: '任务图版本或标识不受支持' }
  }
  if (!Number.isInteger(graph.revision) || graph.revision < 1) {
    return { kind: 'invalid', reason: '任务图版本号无效' }
  }
  if (graph.subtasks.length === 0 || graph.subtasks.length > MAX_SUBTASKS) {
    return { kind: 'invalid', reason: '子任务数量超出上限' }
  }
  if (!Number.isInteger(graph.maxParallel) || graph.maxParallel < 1) {
    return { kind: 'invalid', reason: '并行上限无效' }
  }
  const effective = Math.min(graph.maxParallel, MAX_PARALLEL)
  const ids = new Set<string>()
  for (const subtask of graph.subtasks) {
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(subtask.id) || ids.has(subtask.id)) {
      return { kind: 'invalid', reason: '子任务标识重复或无效' }
    }
    ids.add(subtask.id)
    if (subtask.permission !== 'read-only') {
      return { kind: 'invalid', reason: '子任务权限超出只读范围' }
    }
    if (!Number.isInteger(subtask.budget) || subtask.budget < 1) {
      return { kind: 'invalid', reason: '子任务预算无效' }
    }
    if (!subtask.botId || !subtask.evidenceUid || !subtask.goal || subtask.goal.length > 500) {
      return { kind: 'invalid', reason: '子任务缺少 Bot、依据或目标' }
    }
    if (!subtask.model || !subtask.agent) {
      return { kind: 'invalid', reason: '子任务缺少已确认的模型或执行方式' }
    }
  }
  for (const subtask of graph.subtasks) {
    if (subtask.dependsOn.some((id) => id === subtask.id || !ids.has(id))) {
      return { kind: 'invalid', reason: '子任务依赖不存在或指向自身' }
    }
  }
  if (!Number.isInteger(graph.budgetCap) || graph.budgetCap < 1) {
    return { kind: 'invalid', reason: '本次预算上限无效' }
  }
  if (executionWaves(graph).length === 0) {
    return { kind: 'invalid', reason: '子任务依赖成环' }
  }
  return { kind: 'valid', graph: { ...graph, maxParallel: effective } }
}

/** Topological levels: every id in a level may start together, and each level waits for the one before. */
export function executionWaves(graph: TaskGraph): string[][] {
  const remaining = new Map(graph.subtasks.map((subtask) => [subtask.id, subtask]))
  const waves: string[][] = []
  const done = new Set<string>()
  while (remaining.size > 0) {
    const wave = [...remaining.values()]
      .filter((subtask) => subtask.dependsOn.every((id) => done.has(id)))
      .map((subtask) => subtask.id)
    if (wave.length === 0) {
      return []
    }
    for (const id of wave) {
      remaining.delete(id)
      done.add(id)
    }
    waves.push(wave)
  }
  return waves
}

export type ClauseAssignment =
  | {
      kind: 'assigned'
      botId: string
      botName: string
      agent: string
      model: string
      evidenceUid: string
      evidenceTitle: string
      routeReason?: string
      projectId?: string
      scope?: 'public-project-readonly' | 'plain-text-home-qa'
    }
  | { kind: 'unresolved'; reason: string }

/** Build the graph from the confirmed words. An unresolved clause stops the whole graph; nothing is guessed. */
export function composeTaskGraph(input: {
  graphId: string
  revision: number
  now: number
  utterance: string
  requirement: SubtaskRequirement
  budgetCap: number
  maxParallel?: number
  assign: (clause: Clause) => ClauseAssignment
}): GraphValidation {
  const clauses = splitClauses(input.utterance)
  if (clauses.length === 0) {
    return { kind: 'invalid', reason: '没有可执行的目标' }
  }
  const subtasks: SubtaskSpec[] = []
  for (const [index, clause] of clauses.entries()) {
    const assigned = input.assign(clause)
    if (assigned.kind === 'unresolved') {
      return { kind: 'invalid', reason: `${clause.text}：${assigned.reason}` }
    }
    subtasks.push({
      id: `s${index + 1}`,
      botId: assigned.botId,
      botName: assigned.botName,
      agent: assigned.agent,
      model: assigned.model,
      goal: clause.text,
      evidenceUid: assigned.evidenceUid,
      evidenceTitle: assigned.evidenceTitle,
      routeReason: assigned.routeReason,
      projectId: assigned.projectId,
      scope: assigned.scope,
      permission: input.requirement.permission,
      budget: input.requirement.budget,
      dependsOn: clause.after === null ? [] : [`s${clause.after + 1}`],
      sideEffect: outwardClause.test(clause.text)
    })
  }
  return validateTaskGraph({
    version: 1,
    graphId: input.graphId,
    revision: input.revision,
    createdAt: input.now,
    parentGoal: input.utterance.slice(0, 500),
    budgetCap: input.budgetCap,
    maxParallel: input.maxParallel ?? MAX_PARALLEL,
    subtasks
  })
}
