import { sendRemoteRuntimeRequestOnSocket } from '../shared/remote-runtime/requests/remote-runtime-request-socket'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import nacl from 'tweetnacl'
import { WebSocketServer } from 'ws'
import { RemoteRuntimeSharedControlConnection } from '../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import { E2EEChannel } from '../main/runtime/rpc/mobile/e2ee/e2ee-channel'
import type { RpcContext } from '../main/runtime/rpc/core'
import { denyRpcMethodForCaller } from '../main/runtime/rpc/callers/rpc-caller-scope'
import { SPEECH_METHODS } from '../main/runtime/rpc/methods/speech/speech'
import { BotItemsStore } from '../main/bots/bot-items-store'
import type { BotItemRecord } from '../main/bots/bot-items-schema'
import { botItemViewsFromRows, type BotItemViewDeps } from '../main/bots/bot-item-views'
import { PLANNER } from '../shared/rpc-contract/speech/assistant-call'
import type { RpcClient } from '../../mobile/src/transport/rpc/rpc-client-contract'

export async function pairedChecklist(audio: (method: string, data: unknown) => Promise<unknown>) {
  const key = nacl.box.keyPair()
  const credential = randomUUID(),
    deviceId = randomUUID()
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('missing local port')
  }
  const connection = {
    endpoint: `ws://127.0.0.1:${address.port}`,
    hostPublicKeyB64: Buffer.from(key.publicKey).toString('base64'),
    credential: { kind: 'token' as const, deviceToken: credential }
  }
  const transport = new RemoteRuntimeSharedControlConnection(connection)
  const store = BotItemsStore.open(':memory:')
  const bot = {
    id: 'test-only',
    name: 'fixture',
    chatSessionId: 'isolated-home',
    agent: 'codex',
    launch: { model: PLANNER },
    paused: false
  }
  const criterion = '播放到第 3 秒，检查主体是否出框，全程可见才通过'
  const { uid } = store.add(
    {
      ownerBotId: bot.id,
      chatId: bot.chatSessionId,
      source: { kind: 'home', title: null },
      title: '样品演示短片质量检查',
      status: 'planned',
      links: [],
      description: 'fixture-only description never exported',
      doneMeans: [
        '定格开头和第 3 秒，放大核对样品标记，两处均清晰才通过',
        '回放开头 3 秒，逐帧核对拍板声与合板时刻，相差不超过 1 帧才通过',
        criterion,
        criterion,
        '在第 3.2 秒检查转场亮度，确认压暗幅度',
        '核对第 2 秒与第 5 秒的背景颜色，确认调色连续',
        '检查包装文案是否与说明书一致'
      ].join('；')
    },
    { kind: 'bot', botId: bot.id, chatId: bot.chatSessionId }
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The test item has no links, workers, or dependencies outside its in-memory home.
  const deps = {
    bots: () => [bot],
    owningChat: () => ({ id: bot.chatSessionId, kind: 'home', title: null })
  } as unknown as BotItemViewDeps
  const views = async (records: BotItemRecord[]) =>
    botItemViewsFromRows(
      deps,
      records,
      store.viewRows(
        records.map((r) => r.uid),
        true
      ),
      false
    )
  const [item] = await views([store.get(uid)!])
  if (!item) {
    throw new Error('missing test item')
  }
  const target = {
    bot: bot.name,
    agent: bot.agent,
    model: PLANNER,
    item: { ...item, doneMeans: null, description: null }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only the two assistant handlers can enter this runtime. It has no mail, providers, or profile.
  const runtime = {
    bots: { assertEnabled() {}, list: () => [bot] },
    botItems: { store: () => store, views }
  } as unknown as RpcContext['runtime']
  const methods: string[] = []
  const businessChannels = new Set<E2EEChannel>()
  let authenticated = 0
  const errors: string[] = []
  server.on('connection', (socket) => {
    const channel = new E2EEChannel(socket, {
      serverSecretKey: key.secretKey,
      requireV2: true,
      resolveAuthenticatedDevice: (sample) =>
        sample === credential
          ? {
              deviceId,
              scope: 'mobile',
              clientId: 'test-client',
              callerFingerprint: 'fixture',
              credentialRevision: 0,
              deviceToken: sample
            }
          : null,
      onReady: (c) => {
        if (c.transcriptHashB64) {
          authenticated++
        }
      },
      onError: (code, reason) => {
        errors.push(reason)
        socket.close(code)
      }
    })
    async function receive(method: string, data: unknown) {
      const auth = channel.authenticatedDevice
      if (!channel.transcriptHashB64 || !auth || auth.deviceId !== deviceId) {
        throw new Error('unauthenticated')
      }
      if (method === 'status.get') {
        return { runtimeId: 'fixture', capabilities: [] }
      }
      businessChannels.add(channel)
      methods.push(method)
      const context: RpcContext = {
        runtime,
        clientKind: 'mobile',
        clientId: auth.clientId,
        pairedDeviceId: auth.deviceId,
        callerScope: { kind: 'mobile' },
        caller: { kind: 'paired-device', deviceId: auth.deviceId }
      }
      const operation = SPEECH_METHODS.find((s) => s.name === method)
      if (
        !operation ||
        denyRpcMethodForCaller({ kind: 'mobile' }, method, operation.permission, operation.share)
      ) {
        throw new Error('method denied')
      }
      if (
        operation.name === 'speech.assistant.plan' ||
        operation.name === 'speech.assistant.checklist'
      ) {
        if (operation.name === 'speech.assistant.plan') {
          return operation.handler(operation.params.parse(data), context)
        }
        return operation.handler(operation.params.parse(data), context)
      }
      if (!method.startsWith('speech.dictation.') && method !== 'speech.models.list') {
        throw new Error('unexpected method')
      }
      return audio(method, operation.params?.parse(data))
    }
    channel.onMessage((raw, reply) => {
      const { id, method, params } = JSON.parse(raw)
      void receive(method, params).then(
        (result) =>
          reply(JSON.stringify({ id, ok: true, result, _meta: { runtimeId: 'fixture' } })),
        (reason) => {
          const message = String(reason)
          errors.push(message)
          reply(JSON.stringify({ id, ok: false, error: { code: 'denied', message } }))
        }
      )
    })
    socket.on('message', (data) => channel.handleRawMessage(data.toString()))
    socket.on('close', () => channel.destroy())
  })
  const client: RpcClient = {
    getState: () => 'connected',
    onStateChange: () => () => {},
    subscribe: () => () => {},
    notifyForeground() {},
    close() {
      transport.close()
    },
    updateTerminalSubscriptionViewport() {},
    getReconnectAttempt: () => 0,
    getLastConnectedAt: () => null,
    async sendRequest(method, params, opts) {
      const response = await transport.request(method, params, opts?.timeoutMs ?? 10000)
      return response.ok ? response : { ok: false, id: response.id, error: response.error }
    }
  }
  return {
    client,
    methods,
    errors,
    store,
    target,
    credentialCount: () => authenticated,
    businessChannels: () => businessChannels.size,
    probe: () => sendRemoteRuntimeRequestOnSocket(connection, 'status.get', {}, 3000),
    async close() {
      transport.close()
      for (const socket of server.clients) {
        socket.terminate()
      }
      await new Promise<void>((resolve) => server.close(() => resolve()))
      store.dispose()
    }
  }
}
