import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import type { DictationCapture } from '../platform/audio-capture/dictation-capture-contract'
import { CALL_TURNS } from '../../../src/shared/rpc-contract/speech/assistant-call'
import {
  initialCall,
  openAudio,
  sendAudio,
  finishAudio,
  cancelAudio,
  discardAudio,
  voiced,
  localModel,
  AudioBufferQueue,
  type CallState,
  type CallView,
  type Reader,
  type Sink
} from './call-audio'
export type { CallState, CallView, Reader } from './call-audio'
// A phone keeps a single mic subscription. Each endpoint rotates only the host
// recognizer under the same call prefix. No audio is retained after hangup.
export class AssistantCall {
  private view = initialCall
  private ended = false
  private started = false
  private stream = ''
  private seq = 0
  private frames = new AudioBufferQueue()
  private draining = false
  private loud = 0
  private quiet = 0
  private serial = 0
  private removers: (() => void)[] = []
  private deadline?: ReturnType<typeof setTimeout>
  private reconnect?: ReturnType<typeof setTimeout>
  private watchdog?: ReturnType<typeof setTimeout>
  private replies: Promise<void> = Promise.resolve()
  constructor(
    private client: RpcClient,
    private mic: DictationCapture,
    private reader: Reader,
    readonly id: string,
    private sink: Sink
  ) {}
  private update(p: Partial<CallView>) {
    this.view = { ...this.view, ...p }
    this.sink.view(this.view)
  }
  stop(state: CallState = '已挂断', note = '') {
    if (this.ended) {
      return
    }
    this.ended = true
    this.serial++
    clearTimeout(this.deadline)
    clearTimeout(this.reconnect)
    clearTimeout(this.watchdog)
    for (const remove of this.removers) {
      remove()
    }
    this.reader.stop()
    if (this.started) {
      this.mic.release()
    }
    this.reader.enable(false)
    this.frames.clear()
    cancelAudio(this.client, this.stream)
    this.update({ state, reading: false, note })
    this.sink.end()
  }
  mute() {
    if (this.ended) {
      return
    }
    this.frames.clear()
    this.loud = this.quiet = 0
    this.update({ muted: !this.view.muted })
    // Do not splice pre-mute speech into the next utterance.
    this.rotate = true
    void this.drain()
  }
  private rotate = false
  interrupt() {
    if (this.ended) {
      return
    }
    this.serial++
    this.reader.stop()
    if (this.view.turn >= CALL_TURNS) {
      this.stop('已达上限', '已打断读回')
      return
    }
    this.update({ reading: false, note: '已打断，可以继续说' })
    // Playback stops at once, so the speaker tail still in the microphone would otherwise reach the
    // recognizer as the next utterance. Drop queued frames and rotate the host stream, as mute does.
    this.frames.clear()
    this.loud = this.quiet = 0
    this.rotate = true
    void this.drain()
  }
  private async open() {
    const id = this.id + '-' + ++this.streamNumber
    this.stream = id
    this.seq = 0
    this.loud = this.quiet = 0
    await openAudio(this.client, id, this.view.model)
    if (this.ended) {
      cancelAudio(this.client, id)
    }
  }
  private streamNumber = 0
  private connection(connected: boolean) {
    if (this.ended) {
      return
    }
    if (!connected) {
      if (!this.reconnect) {
        this.reconnect = setTimeout(() => this.stop('超时', '重连超时，已停止采集'), 12000)
      }
      this.update({ state: '重连中' })
    } else {
      clearTimeout(this.reconnect)
      this.reconnect = undefined
      this.update({ state: '通话中' })
      void this.drain()
    }
  }
  async begin() {
    if (this.started || this.ended || this.deadline) {
      return
    }
    this.deadline = setTimeout(() => this.stop('超时', '通话已满五分钟'), 300000)
    try {
      const model = await localModel(this.client)
      if (this.ended) {
        return
      }
      if (!model) {
        this.stop('无法通话', '电脑未启用本地听写或缺少已安装的模型，请打字')
        return
      }
      this.update({ model: model.id })
      await this.open()
      if (this.ended) {
        return
      }
      this.reader.enable(true)
      this.started = true
      const permission = await this.mic.open()
      if (this.ended) {
        this.mic.release()
        return
      }
      if (!permission.ok) {
        this.stop('无法通话', '请允许麦克风，或改用文字')
        return
      }
      const data = this.mic.onChunk(({ data, droppedBytes }) => {
        if (this.ended) {
          return
        }
        if (droppedBytes || this.frames.buffered + data.length > 384000) {
          this.stop('已中断', '音频丢失，未提交残句')
          return
        }
        clearTimeout(this.watchdog)
        this.watchdog = setTimeout(() => this.stop('超时', '没有收到麦克风音频'), 16000)
        if (this.view.muted) {
          return
        }
        this.frames.push(data, this.view.reading)
        void this.drain()
      })
      const interruption = this.mic.onInterruption(() => this.stop('已中断', '麦克风被占用'))
      this.removers.push(
        () => data.remove(),
        () => interruption.remove(),
        this.client.onStateChange((s) => this.connection(s === 'connected'))
      )
      if (!this.mic.begin()) {
        throw new Error('mic_unavailable')
      }
      this.watchdog = setTimeout(() => this.stop('超时', '没有收到麦克风音频'), 16000)
      this.connection(this.client.getState() === 'connected')
    } catch {
      this.stop('无法通话', '配对、麦克风或电脑版本不支持本地通话，请打字')
    }
  }
  private submit(text: string) {
    const serial = ++this.serial
    const n = this.view.turn + 1
    this.update({ transcript: text, turn: n, note: '正在分析第 ' + n + ' 句' })
    this.replies = this.replies
      .then(async () => {
        if (this.ended) {
          return
        }
        const reply = await this.sink.turn(text, this.id)
        if (this.ended || serial !== this.serial) {
          return
        }
        if (reply && this.loud === 0) {
          this.update({ reading: true, note: '正在读回，点打断后可改口' })
          const ok = await this.reader.speak(reply).catch(() => false)
          if (this.ended || serial !== this.serial) {
            return
          }
          this.update({
            reading: false,
            note: ok ? '可以继续说' : '文字回执已完成，语音回播未接入'
          })
        } else {
          this.update({ note: reply ? '可以继续说' : '建议未生成，请查看原因' })
        }
        if (n >= CALL_TURNS) {
          this.stop('已达上限', this.view.note)
        }
      })
      .catch(() => this.stop('已中断', '建议响应失败，已保持只读'))
  }
  private async drain() {
    if (this.draining || this.ended || this.view.state !== '通话中') {
      return
    }
    this.draining = true
    try {
      while (
        !this.ended &&
        this.view.state === '通话中' &&
        (this.frames.buffered >= 6144 || this.rotate)
      ) {
        if (this.rotate) {
          this.rotate = false
          await discardAudio(this.client, this.stream)
          this.stream = ''
          if (!this.ended && !this.view.muted && !this.rotate) {
            await this.open()
          }
          continue
        }
        const bytes = this.frames.take()
        const id = this.stream
        let result
        try {
          result = await sendAudio(this.client, id, this.seq, bytes)
        } catch (error) {
          if (this.ended) {
            return
          }
          // Same stream and sequence only, after the host negotiated deduplication.
          if (this.client.getState() === 'connected') {
            throw error
          }
          if (!this.rotate && !this.view.muted) {
            this.frames.retry(bytes)
          }
          this.connection(false)
          return
        }
        if (this.ended) {
          return
        }
        if (result.dictationId !== id || result.audioLimitReached) {
          throw new Error('audio_limit')
        }
        this.seq++
        if (this.rotate || this.view.muted || this.view.reading) {
          continue
        }
        if (result.text) {
          this.update({ transcript: result.text })
        }
        if (voiced(bytes)) {
          this.loud++
          this.quiet = 0
        } else {
          this.quiet++
        }
        if (this.quiet >= 7 && (this.loud >= 2 || (this.loud > 0 && !!result.text))) {
          const text = await finishAudio(this.client, id)
          if (this.ended) {
            return
          }
          if (text && !this.rotate && this.view.turn < CALL_TURNS) {
            this.submit(text)
          }
          if (this.view.turn >= CALL_TURNS) {
            this.frames.clear()
            this.mic.release()
            this.started = false
            clearTimeout(this.watchdog)
            return
          }
          if (!this.rotate) {
            await this.open()
          }
        }
      }
    } catch {
      this.stop('已中断', '电脑听写连接中断，未提交残句')
    } finally {
      this.draining = false
    }
  }
}
