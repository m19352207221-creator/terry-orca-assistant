import { useEffect, useRef } from 'react'
import { randomSecureBytes } from '../platform/random-secure-bytes'
import { writePortableMemory } from './portable-memory'
import type { PortableMemory } from './native-assistant-policy'
import { recordCorrection, recordTerminalOutcome } from './routing-feedback'
import { recordRoutingOutcome } from './routing-learning'
import { routeCategory } from './assistant-routing'
import { ask } from './assistant-controls'
import type { Proposal, Receipt } from './call-plan'
import type { GraphSnapshot, SubtaskRecord } from './multi-bot-scheduler'
import type { CorrectionKind } from './TaskGraphCard'

const id = () => Array.from(randomSecureBytes(12), (v) => v.toString(16).padStart(2, '0')).join('')

/**
 * Learns only from terminal receipts and Terry's own corrections. Nothing here writes a permission,
 * a budget or a privacy flag: the entries only move later candidate ranking.
 */
export function useAssistantLearning({
  receipts,
  plans,
  snapshot,
  memory,
  setMemory,
  setStatus
}: {
  receipts: readonly Receipt[]
  plans: readonly Proposal[]
  snapshot: GraphSnapshot | null
  memory: PortableMemory
  setMemory: (v: PortableMemory) => void
  setStatus: (s: string) => void
}) {
  const receiptSeen = useRef(new Set<string>())
  const subtaskSeen = useRef(new Set<string>())

  function saveMemory(next: PortableMemory) {
    setMemory(next)
    try {
      writePortableMemory(next)
    } catch {
      setStatus('路由学习记录未能保存，仍保留当前结果')
    }
  }

  useEffect(() => {
    let nextMemory = memory
    let changed = false
    for (const receipt of receipts) {
      if (
        !['succeeded', 'failed', 'canceled'].includes(receipt.state) ||
        receiptSeen.current.has(receipt.requestId)
      ) {
        continue
      }
      const planForReceipt = plans.find((plan) => plan.requestId === receipt.requestId)
      if (!planForReceipt?.target) {
        continue
      }
      receiptSeen.current.add(receipt.requestId)
      nextMemory = recordRoutingOutcome(
        nextMemory,
        {
          version: 1,
          revision: planForReceipt.revision,
          goal: planForReceipt.decision.goal,
          rationale: planForReceipt.decision.rationale,
          references: [
            {
              uid: planForReceipt.target.item.uid,
              number: planForReceipt.target.item.number,
              title: planForReceipt.target.item.title
            }
          ],
          candidate_bot: {
            id: planForReceipt.target.item.owner.botId,
            name: planForReceipt.target.bot
          },
          model: { name: planForReceipt.model, calls: 'unknown', cost: planForReceipt.cost },
          expected_calls: 'unknown',
          expected_cost: planForReceipt.cost,
          side_effects: [],
          requires_confirmation: true
        },
        receipt
      )
      changed = true
    }
    if (changed && nextMemory !== memory) {
      saveMemory(nextMemory)
    }
  }, [receipts, plans, memory, setStatus])

  useEffect(() => {
    if (!snapshot) {
      return
    }
    let next = memory.routing_feedback ?? []
    let changed = false
    for (const subtask of snapshot.subtasks) {
      if (
        !['succeeded', 'failed', 'canceled'].includes(subtask.state) ||
        !subtask.requestId ||
        subtaskSeen.current.has(subtask.requestId)
      ) {
        continue
      }
      subtaskSeen.current.add(subtask.requestId)
      const list = recordTerminalOutcome(next, memory.confirmed_preferences, {
        scope: {
          project: subtask.evidenceUid,
          category: routeCategory(subtask.goal),
          botId: subtask.botId
        },
        requestId: subtask.requestId,
        state: subtask.state,
        at: Date.now()
      })
      if (list !== next) {
        next = list
        changed = true
      }
    }
    if (changed) {
      saveMemory({ ...memory, routing_feedback: next })
    }
  }, [snapshot, memory])

  /** Terry's own correction: it changes later ranking only, and says so before it lands. */
  function correct(subtask: SubtaskRecord, kind: CorrectionKind) {
    const scope = {
      project: subtask.evidenceUid,
      category: routeCategory(subtask.goal),
      botId: subtask.botId
    }
    const note =
      kind === 'avoid'
        ? '以后这类任务避开 ' + subtask.botName
        : '以后这类任务优先交给 ' + subtask.botName
    ask(
      '纠正这类任务的路由？',
      kind === 'once'
        ? '仅本次，不写入长期学习。'
        : '只影响以后同类任务的候选排序，不会自动扩大权限、预算或外发范围。\n' +
            subtask.botName +
            ' · ' +
            scope.category +
            ' · ' +
            scope.project +
            '\n' +
            note,
      kind === 'once' ? '仅本次' : '确认纠正',
      () => {
        const before = memory.routing_feedback ?? []
        const list = recordCorrection(before, memory.confirmed_preferences, {
          scope,
          requestId: id() + '-correct',
          at: Date.now(),
          note,
          temporary: kind === 'once',
          weight: kind === 'avoid' ? -3 : 3
        })
        if (list === before) {
          setStatus(kind === 'once' ? '临时说法不会写入长期学习' : '学习已暂停，未记录这次纠正')
          return
        }
        saveMemory({ ...memory, routing_feedback: list })
        setStatus('已记下这次纠正，可随时撤销')
      }
    )
  }

  return { saveMemory, correct }
}
