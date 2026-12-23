// Genuine localhost WebSocket + paired E2EE. Test principal, speech worker, planner
// response and owner inbox are isolated fixtures. No real credentials, profile or mail.
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import nacl from 'tweetnacl'
import { WebSocketServer } from 'ws'
import { it, expect, vi } from 'vitest'
import { sendRemoteRuntimeRequestOnSocket } from '../shared/remote-runtime/requests/remote-runtime-request-socket'
import { RemoteRuntimeSharedControlConnection } from '../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import { E2EEChannel } from '../main/runtime/rpc/mobile/e2ee/e2ee-channel'
import { DictationStart, DictationChunk } from '../shared/rpc-contract/speech/speech-params'
import { PLANNER } from '../shared/rpc-contract/speech/assistant-call'
import { AssistantCall } from '../../mobile/src/personal-assistant/live-call'
import {
  suggest,
  plannerInput,
  createDelegation,
  type Proposal,
  type Target
} from '../../mobile/src/personal-assistant/call-plan'
import { emptyPortableMemory } from '../../mobile/src/personal-assistant/native-assistant-policy'
import type { RpcClient } from '../../mobile/src/transport/rpc/rpc-client-contract'

it('transmits synthetic audio only while listening, reauthenticates and ignores a late plan', async () => {
  const key = nacl.box.keyPair()
  const credential = randomUUID()
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('missing local port')
  }
  const connection = (deviceToken: string) => ({
    endpoint: `ws://127.0.0.1:${address.port}`,
    hostPublicKeyB64: Buffer.from(key.publicKey).toString('base64'),
    credential: { kind: 'token' as const, deviceToken }
  })
  const connect = (deviceToken: string) =>
    new RemoteRuntimeSharedControlConnection(connection(deviceToken))
  const at = 1_700_000_000_000
  const clock = vi.spyOn(Date, 'now').mockReturnValue(at)
  const target: Target = {
    agent: 'codex',
    model: PLANNER,
    bot: 'fixture',
    item: {
      uid: 'synthetic',
      number: 1,
      owner: { botId: 'b', name: null },
      title: '样品检查',
      description: null,
      doneMeans: null,
      chat: { kind: 'home', id: 'home', title: null },
      madeBy: null,
      wait: null,
      question: null,
      links: [],
      closeNote: null,
      status: 'planned',
      version: 1,
      lastEventId: 'e1',
      othersLastEventId: 'e1',
      snoozedUntil: null,
      updatedAt: at,
      createdAt: at,
      lastActivityAt: at,
      closedAt: null
    }
  }
  let authenticated = 0,
    refused = 0,
    plans = 0,
    writes = 0,
    releases = 0,
    cancels = 0,
    late = 0
  const received: Buffer[] = []
  let releaseLate: undefined | (() => void)
  server.on('connection', (socket) => {
    const channel = new E2EEChannel(socket, {
      serverSecretKey: key.secretKey,
      requireV2: true,
      resolveAuthenticatedDevice: (candidate) =>
        candidate === credential
          ? {
              deviceId: 'synthetic',
              scope: 'mobile',
              clientId: 'test-client',
              callerFingerprint: 'test',
              credentialRevision: 0,
              deviceToken: candidate
            }
          : null,
      onReady: (ready) => {
        if (ready.transcriptHashB64) {
          authenticated++
        }
      },
      onError: (code, reason) => {
        if (reason === 'Unauthorized') {
          refused++
        }
        socket.close(code)
      }
    })
    channel.onMessage((raw, reply) => {
      const { id, method, params: p } = JSON.parse(raw)
      const answer = (result: unknown) =>
        reply(JSON.stringify({ id, ok: true, result, _meta: { runtimeId: 'test' } }))
      if (method === 'status.get') {
        answer({ runtimeId: 'test', capabilities: [] })
        return
      }
      if (method === 'speech.models.list') {
        answer({ enabled: true, models: [{ id: 'local', status: 'ready', provider: 'local' }] })
        return
      }
      if (method === 'speech.dictation.start') {
        const data = DictationStart.parse(p)
        answer({ ...data, dedupesResentChunks: true })
        return
      }
      if (method === 'speech.dictation.chunk') {
        const data = DictationChunk.parse(p)
        received.push(Buffer.from(data.audioBase64, 'base64'))
        answer({ dictationId: data.dictationId, text: '检查' })
        return
      }
      if (method === 'speech.dictation.finish') {
        answer({ dictationId: p.dictationId, text: '检查样品' })
        return
      }
      if (method === 'speech.dictation.cancel') {
        cancels++
        answer({ dictationId: p.dictationId })
        return
      }
      if (method === 'speech.assistant.plan') {
        const nth = ++plans
        const resolve = () =>
          answer({
            requestId: p.requestId,
            model: PLANNER,
            hostEventId: `evt-${nth}`,
            cost: 'unknown',
            calls: 1,
            decision: { action: 'checklist', ref: 'r1', goal: '核对样品', rationale: '近期检查' }
          })
        if (nth === 1) {
          resolve()
        } else {
          releaseLate = resolve
        }
        return
      }
      if (method === 'bots.items.owner.show') {
        answer({ item: target.item, events: [] })
        return
      }
      if (method === 'bots.items.owner.comment') {
        writes++
        answer({ eventId: 'e2' })
        return
      }
      throw new Error('Unexpected test operation')
    })
    socket.on('message', (data, binary) => {
      if (binary) {
        throw new Error('Unexpected binary frame')
      }
      channel.handleRawMessage(data.toString())
    })
    socket.on('close', () => channel.destroy())
  })
  const bad = connect(randomUUID())
  let transport = connect(credential)
  let online = true
  let state: (value: 'connected' | 'disconnected') => void = () => {}
  const client: RpcClient = {
    getState: () => (online ? 'connected' : 'disconnected'),
    onStateChange: (cb) => {
      state = cb
      return () => {}
    },
    subscribe: () => () => {},
    notifyForeground() {},
    close() {
      transport.close()
    },
    updateTerminalSubscriptionViewport() {},
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => null,
    async sendRequest(method, p, opts) {
      // Deliberately let the second reply reach the app after the hangup.
      const response = await transport.request(method, p, opts?.timeoutMs ?? 3000)
      if (method === 'speech.assistant.plan' && plans === 2) {
        late++
      }
      return response.ok ? response : { ok: false, id: response.id, error: response.error }
    }
  }
  const work = createDelegation(client, () => true)
  const seen: Proposal[] = []
  const abort = new AbortController()
  let emit: (v: { data: Uint8Array; droppedBytes: number }) => void = () => {}
  const statuses: string[] = []
  const call = new AssistantCall(
    client,
    {
      open: async () => ({ ok: true }),
      begin: () => true,
      release() {
        releases++
      },
      end: async () => {},
      onChunk: (f) => {
        emit = f
        return { remove() {} }
      },
      onInterruption: () => ({ remove() {} })
    },
    { enable() {}, stop() {}, speak: async () => false },
    'loopback-call',
    {
      view: (v) => statuses.push(v.state),
      end: () => abort.abort(),
      turn: async (text, session) => {
        const p = await suggest(
          client,
          plannerInput(session, randomUUID(), text, [target], emptyPortableMemory(), seen.at(-1)),
          [target],
          seen.length + 1,
          abort.signal
        )
        seen.push(p)
        return null
      }
    }
  )
  const pcm = Buffer.alloc(6144)
  for (let i = 0; i < pcm.length / 2; i++) {
    pcm.writeInt16LE(Math.floor(Math.sin(i * 0.17) * 4000), i * 2)
  }
  const feed = (data: Uint8Array) => emit({ data, droppedBytes: 0 })
  const speak = () => {
    for (let i = 0; i < 10; i++) {
      feed(i < 3 ? pcm : Buffer.alloc(6144))
    }
  }
  try {
    const probe = await sendRemoteRuntimeRequestOnSocket(
      connection(credential),
      'status.get',
      {},
      3000,
      undefined,
      undefined,
      undefined,
      [],
      undefined,
      undefined
    )
    expect(probe.ok).toBe(true)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await bad.request('status.get', {}, 1200).catch(() => null)
    } finally {
      bad.close()
      warning.mockRestore()
    }
    expect(refused).toBeGreaterThan(0)
    expect(authenticated).toBe(1)
    expect((await transport.request('status.get', {}, 3000)).ok).toBe(true)
    await call.begin()
    expect(statuses.at(-1)).toBe('通话中')
    feed(pcm)
    await vi.waitFor(() => expect(received.length).toBe(1))
    expect(received[0]?.equals(pcm)).toBe(true)
    call.mute()
    await vi.waitFor(() => expect(cancels).toBe(1))
    speak()
    await transport.request('status.get', {}, 3000)
    expect(received.length).toBe(1)
    call.mute()
    speak()
    await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: 4000 })
    expect(writes).toBe(0)
    const first = await work.submit(seen[0]!, true)
    expect(first.eventId).toBe('e2')
    online = false
    state('disconnected')
    transport.close()
    expect(statuses.at(-1)).toBe('重连中')
    speak()
    transport = connect(credential)
    await transport.request('status.get', {}, 3000)
    online = true
    state('connected')
    expect(authenticated).toBe(3)
    expect(await work.submit(seen[0]!, true)).toBe(first)
    await vi.waitFor(() => expect(releaseLate).toBeDefined(), { timeout: 4000 })
    call.stop()
    const before = received.length
    expect(before).toBe(21)
    speak()
    releaseLate!()
    await vi.waitFor(() => expect(late).toBe(1))
    await vi.waitFor(() => expect(cancels).toBeGreaterThanOrEqual(2))
    expect(releases).toBe(1)
    expect(statuses.at(-1)).toBe('已挂断')
    expect(received.length).toBe(before)
    expect(seen).toHaveLength(1)
    expect(writes).toBe(1)
  } finally {
    clock.mockRestore()
    call.stop()
    bad.close()
    transport.close()
    for (const socket of server.clients) {
      socket.terminate()
    }
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
