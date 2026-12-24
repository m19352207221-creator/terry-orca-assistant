import * as z from 'zod'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { AssistantCall, type CallView } from './live-call'
import type {
  DictationCapture,
  DictationCaptureChunk
} from '../platform/audio-capture/dictation-capture-contract'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import {
  emptyPortableMemory,
  exportPortableMemory,
  mergePreferences,
  availableWork
} from './native-assistant-policy'
import {
  createDelegation,
  plannerInput,
  suggest,
  verifyScope,
  type Target,
  type Proposal,
  failure
} from './call-plan'
import { PLANNER } from '../../../src/shared/rpc-contract/speech/assistant-call'

function sample(): Target {
  const now = Date.now()
  return {
    model: PLANNER,
    bot: 'Sample',
    agent: 'codex',
    item: {
      uid: 'item-example',
      number: 1,
      owner: { botId: 'b', name: null },
      title: '样品演示验收',
      description: null,
      doneMeans: null,
      status: 'planned',
      chat: { kind: 'home', id: 'home', title: null },
      madeBy: null,
      wait: null,
      question: null,
      links: [],
      closeNote: null,
      version: 7,
      lastEventId: 'e7',
      othersLastEventId: 'e6',
      snoozedUntil: null,
      updatedAt: now,
      createdAt: now,
      lastActivityAt: now,
      closedAt: null
    }
  }
}
function wire() {
  const target = sample()
  const seen: string[] = []
  let loud = 0
  let packets = 0,
    round = 0
  const flags = {
    asr: true,
    compatible: true,
    timeout: false,
    bad: false,
    refused: false,
    failSend: false,
    lost: false,
    recoveredId: 'request-1',
    action: 'checklist',
    output: false
  }
  let event: (state: 'connected' | 'reconnecting') => void = () => {}
  const client: RpcClient = {
    notifyForeground: () => {},
    close: () => {},
    getState: () => 'connected',
    onStateChange: (cb) => {
      event = cb
      return () => {}
    },
    subscribe: () => () => {},
    updateTerminalSubscriptionViewport: () => {},
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => null,
    async sendRequest(method, input) {
      const p = z
        .object({
          requestId: z.string().optional(),
          dictationId: z.string().optional(),
          seq: z.number().optional(),
          audioBase64: z.string().default(''),
          assistantGuard: z.object({ version: z.number() }).optional()
        })
        .parse(input ?? {})
      seen.push(method)
      const ok = (result: unknown) => ({ ok: true as const, id: 'a', result })
      const no = {
        id: 'a',
        ok: false as const,
        error: { code: 'denied', message: 'access denied' }
      }
      const dictationId = p?.dictationId
      if (method === 'speech.models.list') {
        return ok({
          enabled: true,
          models: [{ id: 'asr', status: 'ready', provider: flags.asr ? 'local' : 'openai' }]
        })
      }
      if (method === 'speech.dictation.start') {
        packets = 0
        return ok({
          dictationId,
          assistantLocal: flags.compatible,
          modelId: 'asr',
          dedupesResentChunks: true
        })
      }
      if (method === 'speech.dictation.chunk') {
        expect(p.seq).toBe(packets++)
        const pcm = atob(p.audioBase64)
        expect(pcm.length).toBe(6144)
        if (pcm.replace(/\0/g, '').length > 0) {
          loud++
        }
        return ok({ dictationId, text: '增量' + packets })
      }
      if (method === 'speech.dictation.finish') {
        return ok({ dictationId, text: round++ === 0 ? '先给建议，不要执行' : '改成前三秒' })
      }
      if (method === 'speech.dictation.cancel') {
        return ok({ dictationId })
      }
      if (method === 'speech.assistant.plan') {
        if (flags.timeout) {
          throw new Error('timeout')
        }
        return ok({
          model: PLANNER,
          requestId: flags.bad ? 'wrong-id' : p.requestId,
          cost: 'unknown',
          calls: 1,
          hostEventId: 'evt-' + round,
          decision: {
            action: flags.action,
            goal: round === 2 ? '前三秒' : '检查样品',
            ref: 'r1',
            rationale: '近期验收'
          }
        })
      }
      if (method === 'bots.items.owner.list') {
        return ok({ items: [target.item], counts: { planned: 1 }, seenEventId: 'e1' })
      }
      if (method === 'bots.items.owner.show') {
        return ok({
          item: target.item,
          events: flags.lost
            ? [
                {
                  id: 'e12',
                  at: 1,
                  kind: 'commented',
                  actor: { kind: 'owner' },
                  data: { requestId: flags.recoveredId }
                }
              ]
            : flags.output
              ? [
                  {
                    id: 'e11',
                    at: 1,
                    kind: 'commented',
                    actor: { kind: 'bot', botId: 'b', chatId: 'home' },
                    data: { text: '[result request-1] 样品检查清单' }
                  }
                ]
              : []
        })
      }
      if (method === 'bots.items.owner.comment') {
        expect(p.assistantGuard?.version).toBe(7)
        if (flags.failSend) {
          throw new Error('offline')
        }
        return flags.refused ? no : ok({ eventId: flags.lost ? null : 'e8' })
      }
      if (method === 'bots.items.owner.status') {
        return ok({ items: [{ uid: target.item.uid, eventId: 'e9' }] })
      }
      throw new Error('unexpected ' + method)
    }
  }
  const memory = emptyPortableMemory()
  const plans: Proposal[] = []
  const transcript: string[] = []
  const next = async (words = '一个建议') => {
    const request = plannerInput(
      'session-1',
      'request-' + (plans.length + 1),
      words,
      [target],
      memory,
      plans.at(-1)
    )
    const plan = await suggest(client, request, [target], plans.length + 1)
    plans.push(plan)
    return plan
  }
  let feed: (chunk: DictationCaptureChunk) => void = () => {}
  let seize: () => void = () => {}
  const release = vi.fn(),
    stop = vi.fn()
  const mic: DictationCapture = {
    open: async () => ({ ok: true }),
    begin: () => true,
    end: async () => {},
    release,
    onChunk: (cb) => {
      feed = cb
      return { remove() {} }
    },
    onInterruption: (cb) => {
      seize = cb
      return { remove() {} }
    }
  }
  let finishSpeech = (ok: boolean) => {
    void ok
  }
  const views: CallView[] = []
  const call = new AssistantCall(
    client,
    mic,
    {
      enable() {},
      stop: () => {
        stop()
        finishSpeech(false)
      },
      speak: () =>
        new Promise((resolve) => {
          finishSpeech = resolve
        })
    },
    'session-1',
    {
      view: (v) => views.push(v),
      turn: async (words) => {
        transcript.push(words)
        return (await next(words)).decision.goal
      },
      end() {}
    }
  )
  function utter() {
    for (let n = 0; n < 11; n++) {
      feed({ data: new Uint8Array(6144).fill(n < 4 ? 30 : 0), droppedBytes: 0 })
    }
  }
  return {
    call,
    utter,
    views,
    plans,
    transcript,
    seen,
    release,
    stop,
    client,
    flags,
    next,
    target,
    memory,
    play: () => finishSpeech(true),
    seize: () => seize(),
    loud: () => loud,
    move: (offline: boolean) => event(offline ? 'reconnecting' : 'connected'),
    work: createDelegation(client, () => true)
  }
}

afterEach(() => vi.useRealTimers())
describe('native assistant, synthetic PCM and in-process RPC boundary', () => {
  it('delivers two turns, interruption and bound host metadata, never dispatches or saves speech', async () => {
    const w = wire()
    await w.call.begin()
    w.utter()
    await vi.waitFor(() => expect(w.views.at(-1)?.reading).toBe(true))
    expect(w.views.some((v) => v.transcript.startsWith('增量'))).toBe(true)
    w.call.interrupt()
    expect(w.stop).toHaveBeenCalled()
    w.utter()
    await vi.waitFor(() => expect(w.plans.length).toBe(2))
    w.play()
    expect(w.transcript).toEqual(['先给建议，不要执行', '改成前三秒'])
    expect(w.plans[1]).toMatchObject({
      revision: 2,
      requestId: 'request-2',
      hostEventId: 'evt-2',
      model: PLANNER,
      decision: { goal: '前三秒', ref: 'r1' }
    })
    expect(w.plans[0]?.decision.goal).toBe('检查样品')
    expect(w.seen.some((m) => m.startsWith('bots.'))).toBe(false)
    expect(w.memory).toEqual(emptyPortableMemory())
    w.call.stop()
    const count = w.seen.length
    w.utter()
    expect(w.release).toHaveBeenCalledOnce()
    expect(w.seen).toHaveLength(count)
    expect(w.views.at(-1)?.state).toBe('已挂断')
  })
  it('discards muted frames, reconnects and times out closed', async () => {
    vi.useFakeTimers()
    const w = wire()
    await w.call.begin()
    w.call.mute()
    w.utter()
    await vi.advanceTimersByTimeAsync(50)
    expect(w.seen).not.toContain('speech.dictation.finish')
    w.call.mute()
    w.move(true)
    expect(w.views.at(-1)?.state).toBe('重连中')
    w.move(false)
    expect(w.views.at(-1)?.state).toBe('通话中')
    w.move(true)
    await vi.advanceTimersByTimeAsync(12001)
    expect(w.views.at(-1)?.state).toBe('超时')
    expect(w.release).toHaveBeenCalledOnce()
  })
  it('sends only silence to the host while a reply is read back', async () => {
    const w = wire()
    await w.call.begin()
    w.utter()
    await vi.waitFor(() => expect(w.views.at(-1)?.reading).toBe(true))
    const finishes = w.seen.filter((m) => m === 'speech.dictation.finish').length
    const chunks = w.seen.filter((m) => m === 'speech.dictation.chunk').length
    const loud = w.loud()
    // The speaker is still playing: the microphone hears the readback, and none of it may be transcribed.
    w.utter()
    await vi.waitFor(() =>
      expect(w.seen.filter((m) => m === 'speech.dictation.chunk').length).toBe(chunks + 11)
    )
    expect(w.loud()).toBe(loud)
    expect(w.seen.filter((m) => m === 'speech.dictation.finish').length).toBe(finishes)
    expect(w.plans).toHaveLength(1)
    expect(w.views.at(-1)?.reading).toBe(true)
    w.play()
    await vi.waitFor(() => expect(w.views.at(-1)?.reading).toBe(false))
    w.call.stop()
  })
  it('discards queued and host audio when a readback is interrupted', async () => {
    const w = wire()
    await w.call.begin()
    w.utter()
    await vi.waitFor(() => expect(w.views.at(-1)?.reading).toBe(true))
    const cancels = w.seen.filter((m) => m === 'speech.dictation.cancel').length
    w.call.interrupt()
    expect(w.stop).toHaveBeenCalled()
    // The speaker tail still in the microphone must not become the next utterance.
    await vi.waitFor(() =>
      expect(w.seen.filter((m) => m === 'speech.dictation.cancel').length).toBe(cancels + 1)
    )
    w.utter()
    await vi.waitFor(() => expect(w.plans.length).toBe(2))
    expect(w.transcript).toEqual(['先给建议，不要执行', '改成前三秒'])
    w.call.stop()
  })
  it('ends capture and stops playback when the system interrupts the microphone', async () => {
    const w = wire()
    await w.call.begin()
    w.utter()
    await vi.waitFor(() => expect(w.views.at(-1)?.reading).toBe(true))
    w.seize()
    expect(w.views.at(-1)?.state).toBe('已中断')
    expect(w.release).toHaveBeenCalledOnce()
    expect(w.stop).toHaveBeenCalled()
    const count = w.seen.length
    w.utter()
    expect(w.seen).toHaveLength(count)
  })
  it('refuses cloud ASR and old hosts before touching microphone', async () => {
    for (const flag of ['asr', 'compatible'] as const) {
      const w = wire()
      w.flags[flag] = false
      await w.call.begin()
      expect(w.views.at(-1)?.state).toBe('无法通话')
      expect(w.seen).not.toContain('speech.dictation.chunk')
    }
  })
  it('rejects unavailable, late, unaffordable or unbound proposals', async () => {
    const w = wire()
    w.flags.timeout = true
    await expect(w.next()).rejects.toThrow('timeout')
    expect(failure('timeout')).toContain('超时')
    w.flags.timeout = false
    w.flags.bad = true
    await expect(w.next()).rejects.toThrow('mismatch')
    w.flags.bad = false
    for (const action of ['paid', 'external', 'clarify']) {
      w.flags.action = action
      const p = await w.next()
      expect((await w.work.submit(p, true)).state).toBe('failed')
    }
    w.flags.action = 'summary'
    w.target.model = null
    expect((await w.next()).blocked).toBeTruthy()
    expect(w.seen.every((m) => !m.startsWith('bots.'))).toBe(true)
  })
  it('re-reads the authorized scope before and after inference, rejects newly paused work', async () => {
    const w = wire(),
      approved = [{ ...w.target }]
    await verifyScope(w.client, approved, () => true)
    w.target.item = { ...w.target.item, status: 'waiting', version: 8 }
    await expect(verifyScope(w.client, approved, () => true)).rejects.toThrow('scope_changed')
    await expect(
      verifyScope(w.client, approved, () => true, approved[0]!.item.uid)
    ).rejects.toThrow('scope_changed')
  })
  it('refuses paused, hidden, stale and changed tasks, including after confirmation', async () => {
    const w = wire()
    for (const fields of [
      { status: 'waiting' as const },
      { snoozedUntil: Date.now() + 60000 },
      { lastActivityAt: 1 },
      { title: '暂停中的项目' }
    ]) {
      expect(availableWork({ ...w.target.item, ...fields })).toBe(false)
    }
    const p = await w.next()
    w.target.item = { ...w.target.item, status: 'waiting' }
    expect((await w.work.submit(p, true)).state).toBe('failed')
    expect(w.seen).not.toContain('bots.items.owner.comment')
  })
  it('does not write until confirmed, retries an unsent request, dedupes, observes actual keyed event and file', async () => {
    const w = wire(),
      p = await w.next()
    expect((await w.work.submit(p, false)).state).toBe('failed')
    expect(w.seen).toEqual(['speech.assistant.plan'])
    w.flags.failSend = true
    expect((await w.work.submit(p, true)).state).toBe('failed')
    w.flags.failSend = false
    const r = await w.work.submit(p, true)
    expect(r).toMatchObject({ eventId: 'e8', state: 'queued' })
    expect(await w.work.submit(p, true)).toBe(r)
    expect(w.seen.filter((m) => m === 'bots.items.owner.comment')).toHaveLength(2)
    w.target.item.status = 'working'
    const live = await w.work.readReceipt(r)
    expect(live.state).toBe('running')
    w.flags.output = true
    w.target.item.links = [{ kind: 'file', ref: 'output.md' }]
    expect(await w.work.readReceipt(live)).toMatchObject({
      state: 'succeeded',
      files: ['output.md'],
      result: '[result request-1] 样品检查清单'
    })
  })
  it('recovers a lost event ID from the matching owner comment without resending', async () => {
    const w = wire()
    w.flags.lost = true
    const proposal = await w.next()
    const receipt = await w.work.submit(proposal, true)
    expect(receipt.unknown).toBe(true)
    expect(await w.work.readReceipt(receipt)).toMatchObject({
      eventId: 'e12',
      state: 'queued',
      unknown: false
    })
    expect((await w.work.submit(proposal, true)).eventId).toBe('e12')
    expect(w.seen.filter((m) => m === 'bots.items.owner.comment')).toHaveLength(1)
  })
  it('reconciles a lost revision reply and retires only the original request', async () => {
    const w = wire()
    const r = await w.work.submit(await w.next(), true)
    w.flags.lost = true
    w.flags.recoveredId = 'request-2'
    const revision = await w.work.submit(await w.next('改成今天能做的'), true, () => true, r)
    expect(revision).toMatchObject({ unknown: true, replaces: 'request-1' })
    const accepted = await w.work.readReceipt(revision)
    expect(accepted).toMatchObject({ eventId: 'e12', replaces: 'request-1', unknown: false })
    expect(await w.work.readReceipt(r)).toMatchObject({ replacedBy: 'request-2' })
    expect((await w.work.control(accepted, 'waiting', true)).state).toBe('paused')
    expect(w.seen.filter((m) => m === 'bots.items.owner.comment')).toHaveLength(2)
  })
  it('sends only one user-confirmed in-flight correction linked to its original', async () => {
    const w = wire()
    const r = await w.work.submit(await w.next(), true)
    const v2 = await w.next('改成前三秒')
    w.target.item = { ...w.target.item, status: 'working' }
    const live = await w.work.readReceipt(r)
    expect(live.state).toBe('running')
    const retry = await w.work.submit(v2, true, () => true, r)
    expect(retry).toMatchObject({ state: 'queued', replaces: 'request-1' })
    expect(await w.work.readReceipt(live)).toMatchObject({ replacedBy: 'request-2' })
    const blocked = await w.work.submit(
      { ...v2, revision: 3, requestId: 'request-3' },
      true,
      () => true,
      retry
    )
    expect(blocked.state).toBe('failed')
    expect(w.seen.filter((m) => m === 'bots.items.owner.comment')).toHaveLength(2)
  })
  it.each(['waiting', 'canceled'] as const)(
    'calls owner status for %s and keeps old receipt while revising',
    async (mode) => {
      const w = wire()
      const r = await w.work.submit(await w.next(), true)
      const revision = await w.next('我改口了，只检查开头')
      expect(revision.revision).toBe(2)
      expect((await w.work.submit(revision, true)).state).toBe('failed')
      const result = await w.work.control(r, mode, true)
      expect(result.state).toBe(mode === 'waiting' ? 'paused' : 'canceled')
      expect(r.state).toBe('queued')
      expect(w.seen.at(-1)).toBe('bots.items.owner.status')
    }
  )
  it('persists only confirmed personal style, detects conflicts and removes project material', () => {
    const m = emptyPortableMemory()
    m.confirmed_preferences.style = '先给动作'
    const file = exportPortableMemory(m)
    expect(mergePreferences(emptyPortableMemory(), file)).toEqual(m)
    expect(() => mergePreferences(m, file.replace('先给动作', '简短'))).toThrow()
    expect(() =>
      mergePreferences(m, exportPortableMemory({ ...m, temporary_instruction: '只看开头' }))
    ).toThrow()
    expect(() => mergePreferences(m, file.replace('user-confirmed', 'unverified'))).toThrow()
  })
})
