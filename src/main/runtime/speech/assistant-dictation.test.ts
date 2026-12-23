import { describe, it, expect, vi, afterEach } from 'vitest'
import { getDefaultVoiceSettings } from '../../../shared/orca-profiles/constants'
import { partialRuntimeStore } from '../construction/test-context/runtime-store-partial-fixture'
import { RuntimeMobileDictationController } from './runtime-mobile-dictation-controller'
import { SPEECH_METHODS, requireAssistantPhone } from '../rpc/methods/speech/speech'

const { feed, stop, cleanup } = vi.hoisted(() => ({
  feed: vi.fn(() => false),
  stop: vi.fn(async () => undefined),
  cleanup: vi.fn()
}))
vi.mock('../../speech/speech-runtime-service', () => ({
  getSpeechModelManager: () => ({ getModelState: async () => ({ status: 'ready' }) }),
  getSpeechSttService: () => ({
    startDictation: async (_model: string, update: (e: unknown) => void, terms: unknown[]) => {
      expect(terms).toHaveLength(0)
      update({ type: 'partial', text: '提' })
      update({ type: 'final', text: '提建议' })
    },
    feedAudio: feed,
    stopDictation: stop
  })
}))
vi.mock('../../speech/dictation-cleanup-service', () => ({ cleanUpDictatedText: cleanup }))
vi.mock('../../speech/stt-worker-paths', () => ({ hasLocalSpeechRecognizer: () => true }))

const setup = () => {
  const store = partialRuntimeStore({
    getSettings: () => ({ voice: { ...getDefaultVoiceSettings(), enabled: true } })
  })
  return new RuntimeMobileDictationController(() => store)
}
const input = {
  clientId: 'phone',
  dictationId: 'call-1',
  assistantLocal: true as const,
  modelId: 'sense-voice-zh-en-ja-ko-yue'
}
const audio = { ...input, seq: 0, sampleRate: 16000, audioBase64: 'AAEAAg==' }
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})
describe('paired phone isolation, real desktop dictation lifecycle with stub speech worker', () => {
  it('binds streams, rejects other phones, deduplicates audio and skips AI cleanup', async () => {
    const c = setup()
    expect(await c.start(input)).toMatchObject({ assistantLocal: true })
    expect(() => c.feed({ ...audio, clientId: 'stranger' })).toThrow('not_started')
    expect(c.feed(audio)).toMatchObject({ text: '提建议' })
    c.feed(audio)
    expect(feed).toHaveBeenCalledOnce()
    expect((await c.finish(input)).text).toBe('提建议')
    expect(cleanup).not.toHaveBeenCalled()
    await c.start({ ...input, dictationId: 'call-2' })
    await c.cancel({ ...input, dictationId: 'call-2' })
    expect(stop).toHaveBeenCalledTimes(2)
  })
  it('drops abandoned capture after grace and refuses non-local recognition', async () => {
    vi.useFakeTimers()
    const c = setup()
    await expect(c.start({ ...input, modelId: 'invalid-cloud' })).rejects.toThrow('local_asr')
    await c.start(input)
    await vi.advanceTimersByTimeAsync(31000)
    expect(stop).toHaveBeenCalledWith(expect.anything(), { discard: true })
    expect(() => c.feed(audio)).toThrow('not_started')
  })
  it('refuses unpaired and delegated agent calls before inference', async () => {
    const method = SPEECH_METHODS.find((m) => m.name === 'speech.assistant.plan')!
    expect(method.share).toBe('not-shared')
    for (const caller of [
      undefined,
      { kind: 'desktop' },
      { kind: 'paired-device', agent: true, deviceId: 'phone' }
    ] as const) {
      expect(() =>
        requireAssistantPhone({
          caller,
          clientKind: 'mobile',
          clientId: 'example',
          pairedDeviceId: 'phone'
        })
      ).toThrow('mobile_required')
    }
  })
})
