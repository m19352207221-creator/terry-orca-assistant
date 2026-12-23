import type * as fsPromises from 'node:fs/promises'
import { randomUUID, createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { it, expect, vi } from 'vitest'
import { PLANNER, type AssistantRequestData } from '../shared/rpc-contract/speech/assistant-call'
import { AssistantCall } from '../../mobile/src/personal-assistant/live-call'
import { plannerInput, suggest, type Proposal } from '../../mobile/src/personal-assistant/call-plan'
import { fetchChecklist, checkContent } from '../../mobile/src/personal-assistant/local-checklist'
import {
  emptyPortableMemory,
  exportPortableMemory
} from '../../mobile/src/personal-assistant/native-assistant-policy'
import { pairedChecklist } from './paired-checklist-fixture'
import { syntheticSpeech } from './checklist-audio-fixture'

// Replay the decisions from a synthetic two-turn Astra run, never open a provider.
// Neither the acceptance lines nor the generated file are available to the planner.
vi.mock('../main/speech/assistant-planner', () => ({
  async planForPhone(_device: string, request: AssistantRequestData) {
    const revision = !!request.previous
    expect(request.utterance).toMatch(revision ? /前[三3]秒/ : /不要执行/)
    expect(request.utterance).not.toContain('合板')
    return {
      requestId: request.requestId,
      model: PLANNER,
      calls: 1,
      cost: 'unknown',
      hostEventId: revision ? 'replay-two' : 'replay-one',
      decision: {
        action: revision ? 'checklist' : 'summary',
        ref: 'r1',
        goal: revision ? '只检查样品演示短片前3秒' : '核对样品演示',
        rationale: '合成待办的演示质量检查'
      }
    }
  }
}))

const stats = vi.hoisted(() => ({ writes: 0 }))
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof fsPromises>()
  return {
    ...fs,
    async writeFile(...args: Parameters<typeof fs.writeFile>) {
      if (String(args[0]).includes('orca-checklist-')) {
        stats.writes++
      }
      return fs.writeFile(...args)
    }
  }
})

// Loading a real local speech model in the optional synthetic-audio run may take seconds.
it('returns the generated file over the same authenticated link exactly once, without mail', async () => {
  const directory = process.env.ORCA_ASSISTANT_TEST_SYNTHETIC
  const speech = await syntheticSpeech(directory)
  const rig = await pairedChecklist(speech.accept)
  const { client, target, methods } = rig
  const memory = emptyPortableMemory()
  const original = exportPortableMemory(memory)
  const plans: Proposal[] = []
  let emit: (v: { data: Uint8Array; droppedBytes: number }) => void = () => {}
  let state = ''
  const call = new AssistantCall(
    client,
    {
      open: async () => ({ ok: true }),
      begin: () => true,
      release() {},
      end: async () => {},
      onChunk: (f) => {
        emit = f
        return { remove() {} }
      },
      onInterruption: () => ({ remove() {} })
    },
    { enable() {}, stop() {}, speak: async () => false },
    randomUUID(),
    {
      view: (v) => {
        state = `${v.state} ${v.note}`
      },
      end() {},
      async turn(words, session) {
        const input = plannerInput(session, randomUUID(), words, [target], memory, plans.at(-1))
        plans.push(await suggest(client, input, [target], plans.length + 1))
        return null
      }
    }
  )
  try {
    expect((await rig.probe()).ok).toBe(true)
    await call.begin()
    expect(state, rig.errors.join()).toContain('通话中')
    for (const turn of [1, 2]) {
      const pcm = await speech.pcm(turn)
      for (let i = 0; i < pcm.length; i += 1024) {
        emit({ data: pcm.subarray(i, i + 1024), droppedBytes: 0 })
      }
      await vi.waitFor(() => expect(plans.length, state + rig.errors.join()).toBe(turn), {
        timeout: 15000
      })
      expect(stats.writes).toBe(0)
      expect(methods).not.toContain('speech.assistant.checklist')
    }
    call.stop()
    expect(exportPortableMemory(memory)).toBe(original)
    const p = plans[1]!
    expect(p).toMatchObject({
      revision: 2,
      hostEventId: 'replay-two',
      decision: { ref: 'r1', action: 'checklist' }
    })
    expect(p.utterance).toMatch(/前[三3]秒/)
    await expect(fetchChecklist(client, plans[0]!, true, () => true)).rejects.toThrow()
    await expect(fetchChecklist(client, p, false, () => true)).rejects.toThrow()
    expect(stats.writes).toBe(0)
    expect(methods).not.toContain('speech.assistant.checklist')
    const approval = {
      requestId: p.requestId,
      hostEventId: p.hostEventId,
      uid: target.item.uid,
      version: target.item.version
    }
    const method = 'speech.assistant.checklist'
    expect((await client.sendRequest(method, approval)).ok).toBe(false)
    expect(stats.writes).toBe(0)
    const [first, again] = await Promise.all(
      [1, 2].map(() => fetchChecklist(client, p, true, () => true))
    )
    const file = first!.artifact!
    expect(first!.state).toBe('succeeded')
    expect(again!.artifact).toEqual(file)
    expect(stats.writes).toBe(1)
    expect(file).toMatchObject({ ...approval, rows: 3 })
    expect(file.content).toContain('两处均清晰才通过')
    expect(file.content).toContain('相差不超过 1 帧才通过')
    expect(file.content.match(/出框/g)).toHaveLength(1)
    expect(file.content).not.toContain('description')
    expect(file.sha256).toBe(createHash('sha256').update(file.content).digest('hex'))
    expect(() => checkContent(file, `${file.content}!`)).toThrow('mismatch')
    let valid = true
    const late = fetchChecklist(client, p, true, () => valid)
    valid = false
    await expect(late).rejects.toThrow('mismatch')
    const cross: typeof client = {
      ...client,
      async sendRequest(...args) {
        const response = await client.sendRequest(...args)
        return response.ok
          ? { ...response, result: { ...file, requestId: randomUUID() } }
          : response
      }
    }
    await expect(fetchChecklist(cross, p, true, () => true)).rejects.toThrow('mismatch')
    rig.store.ownerStatus(
      { uids: [target.item.uid], to: 'waiting', note: 'Hold test' },
      { kind: 'owner' }
    )
    await expect(fetchChecklist(client, p, true, () => true)).rejects.toThrow()
    expect(stats.writes).toBe(1)
    expect(rig.credentialCount()).toBe(2)
    expect(methods.some((m) => m.startsWith('bots.'))).toBe(false)
    if (directory) {
      expect(speech.counts().chunks).toBeGreaterThan(0)
      const copy = join(directory, file.name)
      await writeFile(copy, file.content, { flag: 'wx' })
      const saved = await readFile(copy, 'utf8')
      checkContent(file, saved)
      expect(saved).toBe(first!.result)
      const proof = {
        ...speech.counts(),
        auth: 'Orca E2EE v2 loopback',
        model: 'replay only',
        ref: p.decision.ref,
        requestId: file.requestId,
        hostEventId: file.hostEventId,
        revision: p.revision,
        rows: file.rows,
        name: file.name,
        sha256: file.sha256,
        bytes: Buffer.byteLength(saved),
        writes: stats.writes,
        botCalls: methods.filter((m) => m.startsWith('bots.')).length,
        planRequests: methods.filter((m) => m === 'speech.assistant.plan').length,
        authenticatedChannels: rig.credentialCount(),
        serverRejections: rig.errors.length,
        receivedSha256: createHash('sha256').update(saved).digest('hex')
      }
      await writeFile(`${copy}.json`, JSON.stringify(proof, null, 2), { flag: 'wx' })
    }
  } finally {
    call.stop()
    await rig.close()
  }
}, 45000)
