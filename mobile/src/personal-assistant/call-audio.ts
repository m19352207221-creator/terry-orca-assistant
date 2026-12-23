import { encodeBase64Bytes } from '../transport/encryption/base64-byte-codec'
import {
  dictationSetupRead as setup,
  dictationSessionCancel as cancel,
  dictationSessionStart as start,
  dictationAudioChunkSend as chunk,
  dictationSessionFinish as finish
} from '../dictation/mobile-dictation-operations'
import * as z from 'zod'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
export type CallState =
  | '连接中'
  | '通话中'
  | '重连中'
  | '已挂断'
  | '已中断'
  | '超时'
  | '无法通话'
  | '已达上限'
export type CallView = {
  state: CallState
  muted: boolean
  turn: number
  transcript: string
  model: string
  note: string
  reading: boolean
}
export const initialCall: CallView = {
  state: '连接中',
  muted: false,
  turn: 0,
  transcript: '',
  model: '',
  note: '',
  reading: false
}
export type Reader = {
  enable: (on: boolean) => void
  stop: () => void
  speak: (text: string) => Promise<boolean>
}
export type Sink = {
  view: (v: CallView) => void
  turn: (text: string, session: string) => Promise<string | null>
  end: () => void
}
export const options = { timeoutMs: 12000, failWhenDisconnected: true }
const packet = z.looseObject({
  dictationId: z.string(),
  text: z.string().optional(),
  audioLimitReached: z.boolean().optional()
})
const active = z.looseObject({
  dictationId: z.string(),
  modelId: z.string(),
  assistantLocal: z.literal(true),
  dedupesResentChunks: z.literal(true)
})

export function voiced(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  let square = 0
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    square += view.getInt16(i, true) ** 2
  }
  return square > 380 ** 2 * (bytes.length / 2)
}

export async function localModel(client: RpcClient) {
  const info = setup.interpret(await setup.request(client, { locale: 'zh-CN' }, options))
  const local = info.models.filter((m) => m.status === 'ready' && m.provider === 'local')
  return info.enabled ? (local.find((m) => m.id === info.selectedModelId) ?? local[0]) : undefined
}

export class AudioBufferQueue {
  private pending: Uint8Array[] = []
  buffered = 0
  clear() {
    this.pending = []
    this.buffered = 0
  }
  push(data: Uint8Array, muted: boolean) {
    this.pending.push(muted ? new Uint8Array(data.length) : data.slice())
    this.buffered += data.length
  }
  retry(bytes: Uint8Array) {
    this.pending.unshift(bytes)
    this.buffered += bytes.length
  }
  take() {
    const bytes = new Uint8Array(6144)
    for (let pos = 0; pos < bytes.length;) {
      const part = this.pending[0]!
      const count = Math.min(part.length, bytes.length - pos)
      bytes.set(part.subarray(0, count), pos)
      pos += count
      this.buffered -= count
      if (part.length === count) {
        this.pending.shift()
      } else {
        this.pending[0] = part.subarray(count)
      }
    }

    return bytes
  }
}
export async function openAudio(client: RpcClient, id: string, modelId: string) {
  const reply = await start.request(
    client,
    { dictationId: id, modelId, assistantLocal: true },
    options
  )
  const result = active.parse(start.interpret(reply))
  if (result.dictationId !== id || result.modelId !== modelId) {
    throw new Error('wrong_stream')
  }
}
export async function sendAudio(
  client: RpcClient,
  dictationId: string,
  seq: number,
  bytes: Uint8Array
) {
  const params = { dictationId, seq, sampleRate: 16000, audioBase64: encodeBase64Bytes(bytes) }
  return packet.parse(chunk.interpret(await chunk.request(client, params, options)))
}
export async function finishAudio(client: RpcClient, dictationId: string) {
  const final = packet.parse(
    finish.interpret(await finish.request(client, { dictationId }, options))
  )
  if (final.dictationId !== dictationId || typeof final.text !== 'string') {
    throw new Error('bad_finish')
  }
  return final.text.trim()
}
export function cancelAudio(client: RpcClient, dictationId: string) {
  if (dictationId) {
    void cancel.request(client, { dictationId }, options).catch(() => undefined)
  }
}
export async function discardAudio(client: RpcClient, dictationId: string) {
  if (dictationId) {
    cancel.interpret(await cancel.request(client, { dictationId }, options))
  }
}
