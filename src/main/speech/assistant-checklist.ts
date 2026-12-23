import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { checklistWindow, selectCriteria } from '../../shared/bots/checklist-window'
import { availableWork } from '../../shared/bots/assistant-work'
import {
  AssistantReply,
  ChecklistConfirm,
  ChecklistFile,
  type AssistantRequestData,
  type AssistantReplyData,
  type ChecklistArtifact,
  type ChecklistApproval
} from '../../shared/rpc-contract/speech/assistant-call'
import type { RpcContext } from '../runtime/rpc/core'
import { ownerActor } from '../runtime/rpc/methods/bots-items-owner-person'

type Entry = {
  requestId: string
  hostEventId: string
  ref: string
  uid: string
  version: number
  title: string
  updated: number
  goal: string
  window: ReturnType<typeof checklistWindow>
  until: number
  pending?: Promise<ChecklistArtifact>
}

// One current capability per authenticated phone. Never accept model output, paths,
// acceptance criteria or file bytes from the client at execution time.
const current = new Map<string, Entry>()
const planning = new Map<string, symbol>()
export async function prepareChecklist(
  device: string,
  request: AssistantRequestData,
  run: () => Promise<AssistantReplyData>
) {
  current.delete(device)
  const turn = Symbol()
  planning.set(device, turn)
  try {
    const response = await run()
    if (planning.get(device) !== turn) {
      throw new Error('assistant_plan_changed')
    }
    retain(device, request, response)
    return response
  } finally {
    if (planning.get(device) === turn) {
      planning.delete(device)
    }
  }
}
function retain(device: string, request: AssistantRequestData, response: AssistantReplyData) {
  const reply = AssistantReply.parse(response)
  const evidence = request.evidence.find((e) => e.ref === reply.decision.ref)
  if (
    reply.requestId !== request.requestId ||
    reply.decision.action !== 'checklist' ||
    !evidence?.local
  ) {
    return
  }
  const entry: Entry = {
    ...evidence.local,
    requestId: request.requestId,
    hostEventId: reply.hostEventId,
    goal: reply.decision.goal,
    window: checklistWindow(request.utterance, reply.decision.goal),
    ref: evidence.ref,
    title: evidence.title,
    updated: evidence.updated,
    until: Date.now() + 300000
  }
  current.set(device, entry)
  setTimeout(() => {
    if (current.get(device) === entry) {
      current.delete(device)
    }
  }, 300000).unref()
}

function currentPlan(device: string, request: ChecklistApproval) {
  const entry = current.get(device)
  if (
    !entry ||
    entry.until <= Date.now() ||
    entry.requestId !== request.requestId ||
    entry.hostEventId !== request.hostEventId ||
    entry.uid !== request.uid ||
    entry.version !== request.version
  ) {
    throw new Error('assistant_plan_changed')
  }
  return entry
}

async function criteriaFor(context: RpcContext, entry: Entry) {
  const { botItems, bots } = context.runtime
  const record = await botItems.store().get(entry.uid)
  if (
    !record ||
    record.actsForAccounts?.length ||
    record.version !== entry.version ||
    record.status !== 'planned'
  ) {
    throw new Error('assistant_scope_changed')
  }
  const [item] = await botItems.views([record], false, true)
  const bot = bots.list().find((b) => b.id === record.ownerBotId)
  if (
    !bot ||
    bot.paused ||
    bot.chatSessionId !== record.chatId ||
    !item ||
    !availableWork(item) ||
    item.uid !== entry.uid ||
    item.owner.botId !== bot.id ||
    item.chat.id !== record.chatId ||
    item.version !== entry.version ||
    item.title.slice(0, 160).trim() !== entry.title ||
    item.lastActivityAt !== entry.updated
  ) {
    throw new Error('assistant_scope_changed')
  }
  return item.doneMeans
}

function clean(text: string) {
  return text
    .replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
function compile(entry: Entry, criteria: string | null) {
  const unique = Array.from(
    new Set(
      (criteria ?? '')
        .split(/[\n\r；;]+/)
        .map((line) =>
          clean(line)
            .replace(/^(?:[-*•]\s+|\d+\.\s+|\d+[、)]\s*|[□☐]\s*)/, '')
            .trim()
        )
        .filter(Boolean)
    )
  )
  if (!unique.length || unique.length > 100) {
    throw new Error('assistant_missing_criteria')
  }
  const { rows, scope } = selectCriteria(unique, entry.window)
  const content = [
    `验收清单 · ${clean(entry.title)}`,
    `本次目标  ${clean(entry.goal)}`,
    `来源  ${entry.ref} · 事项版本 ${entry.version} · ${new Date(entry.updated).toLocaleDateString('sv-SE')}`,
    scope,
    '逐条检查后再勾选。未验证的条目请留空。',
    '',
    ...rows.map((line, i) => `☐ ${i + 1}. ${line}\n    实测记录  ____________________`),
    '',
    `共 ${rows.length} 项 · 未验收`,
    `请求  ${entry.requestId}`,
    ''
  ].join('\n')
  if (content.length > 32768) {
    throw new Error('assistant_criteria_too_long')
  }
  return { content, rows: rows.length }
}
async function build(entry: Entry, criteria: string | null) {
  const document = compile(entry, criteria)
  const name = `checklist-${randomUUID().replaceAll('-', '')}.txt`
  const dir = await mkdtemp(join(tmpdir(), 'orca-checklist-'))
  try {
    const path = join(dir, name)
    await writeFile(path, document.content, { flag: 'wx', mode: 0o600 })
    const bytes = await readFile(path)
    if (bytes.toString('utf8') !== document.content) {
      throw new Error('assistant_file_invalid')
    }
    return ChecklistFile.parse({
      requestId: entry.requestId,
      hostEventId: entry.hostEventId,
      uid: entry.uid,
      version: entry.version,
      name,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      content: bytes.toString('utf8'),
      rows: document.rows
    })
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 2 })
  }
}

export async function makeChecklist(
  device: string,
  params: ChecklistApproval,
  context: RpcContext
) {
  if (
    context.callerScope?.kind !== 'mobile' ||
    context.callerScope.delegated ||
    context.plugin ||
    ownerActor(context).person
  ) {
    throw new Error('assistant_owner_required')
  }
  const approval = ChecklistConfirm.parse(params)
  const entry = currentPlan(device, approval)
  const criteria = await criteriaFor(context, entry)
  if (currentPlan(device, approval) !== entry) {
    throw new Error('assistant_plan_changed')
  }
  entry.pending ??= build(entry, criteria)
  const file = await entry.pending
  if ((await criteriaFor(context, entry)) !== criteria || currentPlan(device, approval) !== entry) {
    throw new Error('assistant_scope_changed')
  }
  return file
}
