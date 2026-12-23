import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  DictationStart,
  DictationHandle,
  DictationChunk
} from '../shared/rpc-contract/speech/speech-params'
import { createTranscribeCppRecognizer } from '../main/speech/stt-transcribe-cpp-recognizer'

export async function syntheticSpeech(directory?: string) {
  const id = 'sense-voice-zh-en-ja-ko-yue'
  const models = process.env.ORCA_ASSISTANT_TEST_MODELS
  if (directory && !models) {
    throw new Error('Explicit local speech model directory required')
  }
  let text = '',
    partials = 0,
    chunks = 0,
    packets = 0,
    round = 0
  const recognizer =
    directory && models
      ? await createTranscribeCppRecognizer(
          {
            speechModulesDir: resolve('node_modules'),
            modelDir: join(models, id),
            files: ['SenseVoiceSmall-Q8_0.gguf'],
            language: 'zh',
            sampleRate: 16000,
            vadModelPath: join(models, 'silero-vad-v6.2', 'silero-vad-v6.2-F32.gguf')
          },
          (e) => {
            if (e.type === 'partial') {
              partials++
            }
            if (e.type === 'chunk') {
              text += e.text
              chunks++
            }
          }
        )
      : null
  async function pcm(index: number) {
    if (!directory) {
      const wave = Buffer.alloc(6144 * 3)
      for (let i = 0; i < wave.length; i += 2) {
        wave.writeInt16LE(Math.floor(8000 * Math.sin(i / 10)), i)
      }
      return Buffer.concat([wave, Buffer.alloc(6144 * 7)])
    }
    const data = await readFile(join(directory, `assistant-synthetic-${index}.wav`))
    const offset = data.indexOf('data')
    if (
      offset === -1 ||
      data.readUInt32LE(24) !== 16000 ||
      data.readUInt16LE(22) !== 1 ||
      data.readUInt16LE(34) !== 16
    ) {
      throw new Error('Expected synthetic 16 kHz mono PCM16')
    }
    return Buffer.concat([data.subarray(offset + 8), Buffer.alloc(68000)])
  }
  async function accept(method: string, data: unknown) {
    if (method === 'speech.models.list') {
      return { enabled: true, models: [{ id, status: 'ready', provider: 'local' }] }
    }
    if (method === 'speech.dictation.start') {
      const open = DictationStart.parse(data)
      text = ''
      recognizer?.open(open.dictationId, [])
      return { ...open, dedupesResentChunks: true }
    }
    if (method === 'speech.dictation.chunk') {
      const packet = DictationChunk.parse(data)
      const b = Buffer.from(packet.audioBase64, 'base64')
      packets++
      await recognizer?.feed(
        packet.dictationId,
        Float32Array.from({ length: b.length / 2 }, (_, i) => b.readInt16LE(i * 2) / 32768),
        16000
      )
      return { dictationId: packet.dictationId, text }
    }
    const { dictationId } = DictationHandle.parse(data)
    if (method === 'speech.dictation.finish') {
      await recognizer?.finish(dictationId)
      round++
      return {
        dictationId,
        text: recognizer ? text : round === 1 ? '先给建议，不要执行' : '改成前三秒，给我一张清单'
      }
    }
    if (method !== 'speech.dictation.cancel') {
      throw new Error('unknown operation')
    }
    recognizer?.discard(dictationId)
    return { dictationId }
  }
  return {
    pcm,
    accept,
    counts: () => ({ packets, partials, chunks, round, asr: recognizer ? id : 'fixture' })
  }
}
