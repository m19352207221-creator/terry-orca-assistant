import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { WebSocketServer } from 'ws'
import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { createScheduler } from '../../mobile/src/personal-assistant/multi-bot-scheduler'
import { createPlainTextDispatchAdapter } from '../../mobile/src/personal-assistant/plain-text-dispatch-adapter'
import { planPlainTextGraph } from '../../mobile/src/personal-assistant/plain-text-graph-plan'
import { readPlainTextCatalog } from '../../mobile/src/personal-assistant/plain-text-qa-service'
import type { UnvalidatedRpcRequestPort } from '../../mobile/src/transport/rpc/unvalidated-rpc-request-port'
import { E2EEChannel } from '../main/runtime/rpc/mobile/e2ee/e2ee-channel'
import { RemoteRuntimeSharedControlConnection } from '../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import { sendRemoteRuntimeRequestOnSocket } from '../shared/remote-runtime/requests/remote-runtime-request-socket'
import {
  PLAIN_TEXT_QA_MODE,
  PLAIN_TEXT_QA_RISK_DISCLOSURE,
  PlainTextQaRpcRequest,
  type PlainTextQaSubmitInput
} from '../shared/rpc-contract/speech/plain-text-qa'
import { matchingPlainTextReply, plainTextQuestionBody } from './plain-text-home-carrier'
import {
  openPlainTextHomeLedger,
  runPlainTextReceipt,
  runPlainTextSubmit
} from './plain-text-home-ledger'

const submitInput = (patch: Partial<PlainTextQaSubmitInput> = {}): PlainTextQaSubmitInput => ({
  action: 'submit',
  mode: PLAIN_TEXT_QA_MODE,
  projectScope: 'none',
  attachments: [],
  includeMemory: false,
  includeHistory: false,
  allowActions: false,
  graphId: 'ptqa-20261224-test',
  subtaskId: 's1',
  requestId: 'ptqa-20261224-test-s1-1',
  botId: 'bot-ui',
  botName: 'UI-Bot',
  question: '请为通用任务应用的手机进度页写按钮和四种状态的短文案',
  ...patch
})

describe('plain-text Home ledger and reply correlation', () => {
  it('enforces at-most-once delivery across concurrent submits, unknown delivery, and restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-plain-text-ledger-'))
    const path = join(root, 'ledger.sqlite')
    const input = submitInput()
    const answered = {
      requestId: input.requestId,
      state: 'answered' as const,
      messageId: 'msg_pt0001',
      replyId: 'msg_pt0002',
      answer: '按钮：开始/暂停/重试；状态：待开始、进行中、已完成、已暂停。'
    }
    let sends = 0
    const carrier = {
      prepare: async () => ({
        homeId: 'home-ui-uuid',
        orchestrationRequestId: '11111111-1111-4111-8111-111111111111',
        send: async () => {
          sends += 1
          throw new Error('timeout after dispatch')
        }
      }),
      recover: async () => answered
    }
    let ledger = openPlainTextHomeLedger(path)
    const concurrent = openPlainTextHomeLedger(path)
    try {
      const results = await Promise.all([
        runPlainTextSubmit(ledger, input, carrier),
        runPlainTextSubmit(concurrent, input, carrier)
      ])
      expect(sends).toBe(1)
      expect(results[0]?.state === 'uncertain' || results[0]?.state === 'answered').toBe(true)
      ledger.close()
      ledger = openPlainTextHomeLedger(path)
      expect(await runPlainTextSubmit(ledger, input, carrier)).toEqual(answered)
      expect(
        await runPlainTextReceipt(
          ledger,
          { graphId: input.graphId, subtaskId: input.subtaskId, requestId: input.requestId },
          carrier
        )
      ).toEqual(answered)
      expect(sends).toBe(1)

      // Mismatched question for same requestId is refused.
      await expect(
        runPlainTextSubmit(ledger, { ...input, question: '换一个不同的问题' }, carrier)
      ).rejects.toThrow('plain_text_qa_ledger_mismatch')
    } finally {
      concurrent.close()
      ledger.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('enforces max 1 question per Bot and max 2 Bots per graph', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-plain-text-cap-'))
    const path = join(root, 'ledger.sqlite')
    const ledger = openPlainTextHomeLedger(path)
    let sends = 0
    const carrier = {
      prepare: async (input: PlainTextQaSubmitInput) => ({
        homeId: `home-${input.botId}`,
        orchestrationRequestId: `req-${input.subtaskId}`,
        send: async () => {
          sends += 1
          return {
            requestId: input.requestId,
            state: 'sent' as const,
            messageId: `msg_sent0${sends}`
          }
        }
      }),
      recover: async () => undefined
    }
    try {
      await runPlainTextSubmit(ledger, submitInput(), carrier)
      await expect(
        runPlainTextSubmit(
          ledger,
          submitInput({ subtaskId: 's2', requestId: 'ptqa-20261224-test-s2-1', botId: 'bot-ui' }),
          carrier
        )
      ).rejects.toThrow('plain_text_qa_cap_one_per_bot')

      await runPlainTextSubmit(
        ledger,
        submitInput({
          subtaskId: 's2',
          requestId: 'ptqa-20261224-test-s2-1',
          botId: 'bot-qa',
          botName: '验收-Bot',
          question: '列断网重连验收用例'
        }),
        carrier
      )
      await expect(
        runPlainTextSubmit(
          ledger,
          submitInput({
            subtaskId: 's3',
            requestId: 'ptqa-20261224-test-s3-1',
            botId: 'bot-extra',
            botName: '额外-Bot',
            question: '第三个问题'
          }),
          carrier
        )
      ).rejects.toThrow('plain_text_qa_cap_exceeded')
      expect(sends).toBe(2)
    } finally {
      ledger.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('correlates only the exact Home reply in the verified Dispatch mailbox and isolates question body', () => {
    const body = plainTextQuestionBody('ptqa-1-s1-1', '写按钮短文案')
    expect(body).toContain('显式无项目、无附件、无记忆历史')
    expect(body).toContain('不要执行其他工具')
    expect(body).toContain('问题：写按钮短文案')

    const home = '49e564a8-68b2-4672-a250-189846a13848'
    const terminal = 'dispatch:ctx_example'
    const messageId = 'msg_example001'
    const reply = {
      id: 'msg_example002',
      from_handle: `orca_session_id:${home}`,
      to_handle: terminal,
      thread_id: messageId,
      subject: 'Re: 普通文本问答',
      type: 'status',
      body: '按钮：重试 / 暂停',
      payload: JSON.stringify({ requestId: messageId, botAnswer: {} })
    }
    for (const wrong of [
      { ...reply, from_handle: 'run:other' },
      { ...reply, to_handle: 'dispatch:ctx_other' },
      { ...reply, thread_id: 'msg_example009' },
      { ...reply, payload: JSON.stringify({ requestId: 'msg_example009', botAnswer: {} }) },
      // A wakeup notification's own reply has a different thread_id and requestId and must never count.
      {
        ...reply,
        id: 'msg_wakeuprep1',
        thread_id: 'msg_wakeup001',
        payload: JSON.stringify({ requestId: 'msg_wakeup001', botAnswer: {} })
      },
      { ...reply, body: '   ' }
    ]) {
      expect(matchingPlainTextReply([wrong], messageId, home, terminal)).toBeUndefined()
    }
    expect(matchingPlainTextReply([reply], messageId, home, terminal)).toEqual({
      replyId: 'msg_example002',
      answer: '按钮：重试 / 暂停'
    })
  })

  it('runs catalog, auto-split, at-most-once ledger submit, and combined delivery over encrypted loopback RPC', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-plain-text-loopback-'))
    const ledger = openPlainTextHomeLedger(join(root, 'ledger.sqlite'))
    const key = nacl.box.keyPair()
    const credential = randomUUID()
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('missing local port')
    }
    let sends = 0
    const carrier = {
      prepare: async (input: PlainTextQaSubmitInput) => ({
        homeId: `home-${input.botId}`,
        orchestrationRequestId: randomUUID(),
        send: async () => {
          sends += 1
          return {
            requestId: input.requestId,
            state: 'sent' as const,
            messageId: `msg_loop00${sends}`
          }
        }
      }),
      recover: async (record: {
        requestId: string
        botId: string
        receipt: { state: string; messageId?: string }
      }) => {
        const messageId =
          'messageId' in record.receipt && record.receipt.messageId
            ? record.receipt.messageId
            : 'msg_loop001'
        return {
          requestId: record.requestId,
          state: 'answered' as const,
          messageId,
          replyId: record.botId === 'b-ui' ? 'msg_repui01' : 'msg_repqa02',
          answer:
            record.botId === 'b-ui'
              ? '按钮：开始/暂停；状态：待开始、进行中、已完成、失败。'
              : '用例1：断网重连核对同请求号不重发。'
        }
      }
    }
    server.on('connection', (socket) => {
      const channel = new E2EEChannel(socket, {
        serverSecretKey: key.secretKey,
        requireV2: true,
        resolveAuthenticatedDevice: (candidate) =>
          candidate === credential
            ? {
                deviceId: 'test-phone',
                scope: 'mobile',
                clientId: 'test-client',
                callerFingerprint: 'test',
                credentialRevision: 0,
                deviceToken: candidate
              }
            : null,
        onReady: () => {},
        onError: (code) => socket.close(code)
      })
      channel.onMessage((raw, reply) => {
        const { id, method, params } = z
          .object({ id: z.string(), method: z.string(), params: z.unknown() })
          .parse(JSON.parse(raw))
        const ok = (result: unknown) =>
          reply(JSON.stringify({ id, ok: true, result, _meta: { runtimeId: 'test' } }))
        const fail = (error: unknown) =>
          reply(
            JSON.stringify({
              id,
              ok: false,
              error: {
                code: 'internal',
                message: error instanceof Error ? error.message : String(error)
              }
            })
          )
        if (method === 'status.get') {
          ok({ runtimeId: 'test', capabilities: [] })
          return
        }
        if (method === 'speech.assistant.plainTextQa') {
          const parsed = PlainTextQaRpcRequest.parse(params)
          if (parsed.action === 'catalog') {
            ok({
              mode: PLAIN_TEXT_QA_MODE,
              botsEnabled: true,
              riskDisclosure: PLAIN_TEXT_QA_RISK_DISCLOSURE,
              bots: [
                {
                  botId: 'b-ui',
                  botName: 'UI-Bot',
                  agent: 'antigravity',
                  paused: false,
                  self: false,
                  ownerOnly: true,
                  hasHome: true,
                  model: null,
                  specialty: '页面设计、交互和图标规范。'
                },
                {
                  botId: 'b-qa',
                  botName: '验收-Bot',
                  agent: 'dsh',
                  paused: false,
                  self: false,
                  ownerOnly: true,
                  hasHome: true,
                  model: null,
                  specialty: '统一承担正式只读独审与验收核查。'
                },
                {
                  botId: 'b-personal',
                  botName: '个人助理',
                  agent: 'codex',
                  paused: false,
                  self: false,
                  ownerOnly: true,
                  hasHome: true,
                  model: null,
                  specialty: '只处理个人生活事务。'
                }
              ]
            })
            return
          }
          if (parsed.action === 'submit') {
            void runPlainTextSubmit(ledger, parsed, carrier).then(ok, fail)
            return
          }
          void runPlainTextReceipt(ledger, parsed, carrier).then(ok, fail)
        }
      })
      socket.on('message', (data, binary) => {
        if (!binary) {
          channel.handleRawMessage(data.toString())
        }
      })
      socket.on('close', () => channel.destroy())
    })
    const endpointConfig = {
      endpoint: `ws://127.0.0.1:${address.port}`,
      hostPublicKeyB64: Buffer.from(key.publicKey).toString('base64'),
      credential: { kind: 'token' as const, deviceToken: credential }
    }
    const probe = await sendRemoteRuntimeRequestOnSocket(endpointConfig, 'status.get', {}, 3000)
    expect(probe.ok).toBe(true)
    const connection = new RemoteRuntimeSharedControlConnection(endpointConfig)
    const phone: UnvalidatedRpcRequestPort = {
      async sendRequest(method, params, options) {
        const response = await connection.request(method, params, options?.timeoutMs ?? 10_000)
        return response.ok
          ? {
              id: response.id,
              ok: true,
              result: response.result,
              ...(response._meta?.runtimeId
                ? { _meta: { runtimeId: response._meta.runtimeId } }
                : {})
            }
          : { id: response.id, ok: false, error: response.error }
      }
    }
    try {
      const catalog = await readPlainTextCatalog(phone)
      const planned = planPlainTextGraph({
        graphId: 'ptqa-loopback-01',
        revision: 1,
        now: 1735000000000,
        utterance:
          '请为一款通用任务应用的手机进度页写按钮和四种状态的短文案，另列断网重连避免重复交付的可观察验收用例，汇总给我',
        catalog
      })
      expect(planned.kind).toBe('ready')
      if (planned.kind !== 'ready') {
        return
      }
      const scheduler = createScheduler(createPlainTextDispatchAdapter(phone))
      const started = await scheduler.start(planned.graph, {
        confirmed: true,
        confirmedSideEffects: []
      })
      expect(started.kind).toBe('ok')
      const settled = await scheduler.poll()
      expect(settled.summary).toMatchObject({ state: 'succeeded', succeeded: 2, failed: 0 })
      expect(sends).toBe(2)
      expect(settled.subtasks.map((s) => s.botName)).toEqual(['UI-Bot', '验收-Bot'])
      expect(settled.subtasks.every((s) => Boolean(s.result))).toBe(true)
    } finally {
      connection.close()
      for (const socket of server.clients) {
        socket.terminate()
      }
      await new Promise<void>((resolve) => server.close(() => resolve()))
      ledger.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
