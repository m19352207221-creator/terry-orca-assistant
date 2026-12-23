import { describe, expect, it, vi } from 'vitest'
import { subscribeAssistantResponse } from './assistant-response-bridge'
import type { AssistantBridgeRequest } from './assistant-response-bridge'

const request = (): AssistantBridgeRequest => ({
  agent: 'codex',
  sessionId: 'session-1',
  requestId: 'request-1',
  evidence: {
    evidence: [
      {
        uid: 'u1',
        number: 1,
        title: '整理资料',
        status: 'planned',
        snoozedUntil: null,
        updatedAt: 1_700_000_000_000
      }
    ],
    candidateBot: { id: 'bot-1', name: '助理' },
    model: { name: 'gpt-6.3-astra', calls: 'unknown', cost: 'unknown' },
    now: 1_700_000_001_000
  },
  timeoutMs: 1_000
})

const planJson = () =>
  JSON.stringify({
    request_id: 'request-1',
    goal: '整理资料',
    rationale: '事项刚更新',
    references: [{ uid: 'u1' }],
    candidate_bot: { id: 'bot-1', name: '助理' },
    model: { name: 'gpt-6.3-astra' },
    expected_calls: 'unknown',
    expected_cost: 'unknown',
    side_effects: ['写回事项回执'],
    requires_confirmation: true
  })

function message(text: string, id = 'host-event-1') {
  return {
    id,
    role: 'assistant',
    model: 'gpt-6.3-astra',
    blocks: [{ type: 'text', text }],
    timestamp: 1_700_000_002_000,
    source: 'transcript'
  }
}

function fakeClient(onSubscribe: (callback: (frame: unknown) => void) => void) {
  return {
    subscribe: vi.fn((_method: string, _params: unknown, callback: (frame: unknown) => void) => {
      onSubscribe(callback)
      return () => undefined
    })
  }
}

describe('assistant response bridge', () => {
  it('delivers model, request, evidence, plan and host event id from a native stream', () => {
    let emit: (frame: unknown) => void = () => undefined
    const client = fakeClient((callback) => {
      emit = callback
    })
    const updates: unknown[] = []
    const stop = subscribeAssistantResponse(client as never, request(), {
      onUpdate: (response) => updates.push(response)
    })
    emit({ type: 'snapshot', messages: [message(planJson())] })
    stop()
    expect(updates).toHaveLength(2)
    expect(updates[1]).toMatchObject({
      status: 'plan',
      requestId: 'request-1',
      modelLabel: 'gpt-6.3-astra',
      evidenceRefs: ['u1'],
      hostEventId: 'host-event-1'
    })
  })

  it('rejects text and host errors without inventing a plan', () => {
    let emit: (frame: unknown) => void = () => undefined
    const client = fakeClient((callback) => {
      emit = callback
    })
    const updates: unknown[] = []
    const stop = subscribeAssistantResponse(client as never, request(), {
      onUpdate: (response) => updates.push(response)
    })
    emit({
      type: 'appended',
      messages: [message('request_id=request-1 我建议先做这个', 'event-2')]
    })
    expect(updates[1]).toMatchObject({ status: 'parse-failed', hostEventId: 'event-2' })
    stop()
    const errorUpdates: unknown[] = []
    const stopError = subscribeAssistantResponse(client as never, request(), {
      onUpdate: (response) => errorUpdates.push(response)
    })
    emit({ type: 'error', message: '权限不足' })
    stopError()
    expect(errorUpdates[1]).toMatchObject({ status: 'failed', error: '权限不足' })
  })

  it('reports timeout as terminal read-only state', () => {
    vi.useFakeTimers()
    let emit: (frame: unknown) => void = () => undefined
    const client = fakeClient((callback) => {
      emit = callback
    })
    const updates: unknown[] = []
    const stop = subscribeAssistantResponse(
      client as never,
      { ...request(), timeoutMs: 10 },
      {
        onUpdate: (response) => updates.push(response)
      }
    )
    vi.advanceTimersByTime(11)
    stop()
    expect(updates[1]).toMatchObject({
      status: 'timeout',
      requestId: 'request-1',
      plan: null
    })
    vi.useRealTimers()
  })
})
