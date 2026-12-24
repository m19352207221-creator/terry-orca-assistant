import { createHash } from 'node:crypto'
import { lstat, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { createScheduler } from '../../mobile/src/personal-assistant/multi-bot-scheduler'
import { createPlainTextDispatchAdapter } from '../../mobile/src/personal-assistant/plain-text-dispatch-adapter'
import { planPlainTextGraph } from '../../mobile/src/personal-assistant/plain-text-graph-plan'
import { readPlainTextCatalog } from '../../mobile/src/personal-assistant/plain-text-qa-service'
import type { UnvalidatedRpcRequestPort } from '../../mobile/src/transport/rpc/unvalidated-rpc-request-port'
import { RuntimeClient } from '../cli/runtime/client'
import type { PlainTextQaBridge } from '../main/bots/assistant-plain-text-qa'
import { resolveOrcadPath } from '../main/orcad/host-runtime/orcad-app-paths'
import { isAgentChatPermissionMode } from '../shared/agent-launch/permissions/agent-chat-permission-values'
import type { Bot } from '../shared/bot-types'
import { restrictWindowsDirectoryAsync } from '../shared/secure-storage/secure-path-windows-acl'
import { createInstalledHostPlainTextCarrier } from './plain-text-home-carrier'
import {
  openPlainTextHomeLedger,
  runPlainTextReceipt,
  runPlainTextSubmit
} from './plain-text-home-ledger'
import { readProjectRoutingPreflight } from './project-routing-preflight'

export async function inspectLocalComparisonTarget() {
  const client = new RuntimeClient(undefined, 5_000, null, null)
  const { result } = await client.call<{ bots: Bot[]; botsEnabled?: boolean }>('bots.list')
  const matches = result.bots.filter(({ name }) => name === '\u9a8c\u6536-Bot')
  const target = matches.length === 1 ? matches[0] : undefined
  const model = target?.launch?.model
  return {
    matches: matches.length,
    botsEnabled: result.botsEnabled === true,
    dsh: target?.agent === 'dsh',
    model: model && /^[a-z\d./:_-]{1,128}$/i.test(model) ? model : null,
    permissionMode: isAgentChatPermissionMode(target?.permissionMode)
      ? target.permissionMode
      : null,
    paused: target ? target.paused === true : null,
    ownerOnly: target
      ? !target.shareViewer && !target.shares?.length && !target.members.length
      : null,
    hasHome: Boolean(target?.chatSessionId),
    matchesConfiguredHome:
      target?.chatSessionId === process.env.ORCA_ASSISTANT_HOME_ACCEPTANCE_TARGET
  }
}

export const PLAIN_TEXT_ACCEPTANCE_GRAPH_ID = 'ptqa-20261224-01'
const PLAIN_TEXT_ACCEPTANCE_UTTERANCE =
  '请为一款通用任务应用的手机进度页写按钮和四种状态的短文案，另列断网重连避免重复交付的可观察验收用例，汇总给我'

export type PlainTextPreflightMode =
  | '--plain-text-preview'
  | '--plain-text-submit-once'
  | '--plain-text-receipt'

export async function runPlainTextPreflight(
  mode: PlainTextPreflightMode,
  withPhone: <T>(
    onConnected: (phone: UnvalidatedRpcRequestPort, authorize: () => void) => Promise<T>,
    bridge: PlainTextQaBridge
  ) => Promise<T>
) {
  const carrier = createInstalledHostPlainTextCarrier()
  const ledgerRoot = join(resolveOrcadPath('appData'), 'orca-fork-acceptance')
  await mkdir(ledgerRoot, { recursive: true, mode: 0o700 })
  if (
    !(await lstat(ledgerRoot)).isDirectory() ||
    (process.platform === 'win32' && !(await restrictWindowsDirectoryAsync(ledgerRoot)))
  ) {
    throw new Error('plain_text_qa_ledger_directory_unavailable')
  }
  const ledger = openPlainTextHomeLedger(
    join(ledgerRoot, `${PLAIN_TEXT_ACCEPTANCE_GRAPH_ID}.sqlite`)
  )
  try {
    return await withPhone(
      async (phone, authorize) => {
        authorize()
        const projectBoundary = await readProjectRoutingPreflight(phone)
        const catalog = await readPlainTextCatalog(phone)
        const plan = planPlainTextGraph({
          graphId: PLAIN_TEXT_ACCEPTANCE_GRAPH_ID,
          revision: 1,
          now: Date.now(),
          utterance: PLAIN_TEXT_ACCEPTANCE_UTTERANCE,
          catalog
        })
        if (mode === '--plain-text-preview' || plan.kind !== 'ready') {
          return {
            transport: 'paired-mobile-loopback',
            mode,
            projectBoundary,
            riskDisclosure: catalog.riskDisclosure,
            catalogCount: catalog.bots.length,
            planKind: plan.kind,
            ...(plan.kind === 'ready'
              ? {
                  subtasks: plan.graph.subtasks.map((s) => ({
                    id: s.id,
                    botName: s.botName,
                    agent: s.agent,
                    model: s.model,
                    goal: s.goal,
                    routeReason: s.routeReason,
                    scope: s.scope,
                    dependsOn: s.dependsOn
                  })),
                  excluded: plan.excluded.map(({ botName, reason }) => ({ botName, reason }))
                }
              : {
                  reason: plan.reason,
                  excluded: plan.excluded.map(({ botName, reason }) => ({ botName, reason }))
                }),
            submissions: 0
          }
        }
        const scheduler = createScheduler(createPlainTextDispatchAdapter(phone), {
          timeoutMs: 240_000
        })
        if (mode === '--plain-text-submit-once') {
          const started = await scheduler.start(plan.graph, {
            confirmed: true,
            confirmedSideEffects: []
          })
          if (started.kind !== 'ok') {
            throw new Error(`plain_text_qa_scheduler_refused:${started.reason}`)
          }
        } else {
          const priorRows = ledger.listByGraph(PLAIN_TEXT_ACCEPTANCE_GRAPH_ID)
          const savedSubtasks = plan.graph.subtasks.map((subtask) => {
            const requestId = `${PLAIN_TEXT_ACCEPTANCE_GRAPH_ID}-${subtask.id}-1`
            const row = priorRows.find((r) => r.requestId === requestId)
            return {
              subtaskId: subtask.id,
              requestId,
              botId: subtask.botId,
              botName: subtask.botName,
              agent: subtask.agent,
              model: subtask.model,
              permission: subtask.permission,
              budget: subtask.budget,
              goal: subtask.goal,
              evidenceUid: subtask.evidenceUid,
              projectId: subtask.projectId ?? '',
              scope: subtask.scope ?? 'plain-text-home-qa',
              evidenceTitle: subtask.evidenceTitle,
              routeReason: subtask.routeReason,
              dependsOn: subtask.dependsOn,
              sideEffect: subtask.sideEffect,
              state:
                row?.receipt.state === 'answered'
                  ? ('succeeded' as const)
                  : row
                    ? ('dispatched' as const)
                    : ('canceled' as const),
              result: row?.receipt.state === 'answered' ? row.receipt.answer : undefined,
              dispatchedAt: Date.now()
            }
          })
          scheduler.restore({
            adapterKind: 'orca-plain-text-home-rpc',
            graphId: PLAIN_TEXT_ACCEPTANCE_GRAPH_ID,
            revision: 1,
            parentGoal: plan.graph.parentGoal,
            budgetCap: plan.graph.budgetCap,
            budgetSpent: priorRows.length,
            summary: {
              state: savedSubtasks.some((s) => s.state === 'dispatched') ? 'running' : 'succeeded',
              succeeded: savedSubtasks.filter((s) => s.state === 'succeeded').length,
              failed: 0,
              canceled: savedSubtasks.filter((s) => s.state === 'canceled').length,
              pending: savedSubtasks.filter((s) => s.state === 'dispatched').length,
              reason: ''
            },
            subtasks: savedSubtasks,
            isolated: []
          })
        }
        let snapshot = scheduler.snapshot()
        const waitMs = mode === '--plain-text-submit-once' ? 180_000 : 10_000
        const deadline = performance.now() + waitMs
        while (snapshot.summary.state === 'running' && performance.now() < deadline) {
          snapshot = await scheduler.poll()
          if (snapshot.summary.state === 'running') {
            await setTimeout(3000)
          }
        }
        const ledgerRows = ledger.listByGraph(PLAIN_TEXT_ACCEPTANCE_GRAPH_ID)
        const inFlightSubtasks = snapshot.subtasks.filter(
          (s) => s.state === 'pending' || s.state === 'dispatched' || s.state === 'running'
        )
        return {
          transport: 'paired-mobile-loopback',
          mode,
          adapterKind: snapshot.adapterKind,
          graphId: snapshot.graphId,
          projectBoundaryGate: projectBoundary.forkCatalog.gate,
          riskDisclosure: plan.riskDisclosure,
          summary: snapshot.summary,
          deliverySummary: {
            answered: snapshot.summary.succeeded,
            inFlight: inFlightSubtasks.length,
            total: snapshot.subtasks.length,
            label:
              inFlightSubtasks.length > 0
                ? `${snapshot.summary.succeeded}/${snapshot.subtasks.length} 实答 + ${inFlightSubtasks.length}/${snapshot.subtasks.length} 在途`
                : `${snapshot.summary.succeeded}/${snapshot.subtasks.length} 实答`
          },
          ledgerEntries: ledgerRows.length,
          excluded: plan.excluded.map(({ botName, reason }) => ({ botName, reason })),
          subtasks: snapshot.subtasks.map((s) => {
            const inFlight =
              s.state === 'pending' || s.state === 'dispatched' || s.state === 'running'
            return {
              subtaskId: s.subtaskId,
              requestId: s.requestId,
              botName: s.botName,
              agent: s.agent,
              model: s.model,
              goal: s.goal,
              routeReason: s.routeReason,
              state: s.state,
              inFlight,
              statusLabel: s.state === 'succeeded' ? '实答' : inFlight ? '在途' : s.state,
              reason: s.reason,
              hasMessageId: Boolean(
                s.eventId || ledgerRows.find((r) => r.requestId === s.requestId)
              ),
              answerSha256: s.result ? createHash('sha256').update(s.result).digest('hex') : null,
              answer: s.result ?? null
            }
          }),
          combinedDelivery: snapshot.subtasks
            .filter((s) => s.state === 'succeeded' && s.result)
            .map((s) => ({ botName: s.botName, goal: s.goal, result: s.result })),
          inFlightDeliveries: inFlightSubtasks.map((s) => ({
            botName: s.botName,
            goal: s.goal,
            status: '在途',
            reason: '未收到原回复，不重发、不编造'
          }))
        }
      },
      {
        catalog: () => carrier.catalog(),
        submit: (input) => {
          if (mode !== '--plain-text-submit-once') {
            throw new Error('plain_text_qa_read_only')
          }
          if (input.graphId !== PLAIN_TEXT_ACCEPTANCE_GRAPH_ID) {
            throw new Error('plain_text_qa_graph_mismatch')
          }
          return runPlainTextSubmit(ledger, input, carrier)
        },
        receipt: (input) => runPlainTextReceipt(ledger, input, carrier)
      }
    )
  } finally {
    ledger.close()
  }
}
