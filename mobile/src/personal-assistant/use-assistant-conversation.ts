import { useRef, useEffect, useState, type RefObject } from 'react'
import { AppState } from 'react-native'
import { randomSecureBytes } from '../platform/random-secure-bytes'
import { useDictationCapture } from '../platform/audio-capture/dictation-capture'
import { readPortableMemory } from './portable-memory'
import { emptyPortableMemory } from './native-assistant-policy'
import { useAssistantGraph } from './use-assistant-graph'
import { useAssistantLearning } from './use-assistant-learning'
import { AssistantCall, type CallView } from './live-call'
import { reader } from './reader'
import { ask } from './assistant-controls'
import { useAssistantWork } from './use-assistant-work'
import { suggest, plannerInput, failure, verifyScope, type Proposal } from './call-plan'
import { PLANNER, CALL_TURNS } from '../../../src/shared/rpc-contract/speech/assistant-call'
import { chooseAssistantRoute } from './assistant-routing'
function retirePlan(generation: RefObject<number>, abort: RefObject<AbortController | null>) {
  generation.current++
  abort.current?.abort()
}
const id = () => Array.from(randomSecureBytes(12), (v) => v.toString(16).padStart(2, '0')).join('')
export function useAssistantConversation() {
  const mic = useDictationCapture()
  const [memory, setMemory] = useState(emptyPortableMemory)
  const [showScope, setShowScope] = useState(false)
  const [status, setStatus] = useState('')
  const [text, setText] = useState('')
  const [audio, setAudio] = useState<CallView>()
  const [plans, setPlans] = useState<Proposal[]>([])
  const [pending, setPending] = useState('')
  const call = useRef<AssistantCall | null>(null)
  const prior = useRef<Proposal | undefined>(undefined)
  const latest = useRef<Proposal | undefined>(undefined)
  const generation = useRef(0)
  const revision = useRef(0)
  const abort = useRef<AbortController | null>(null)
  const inCall = !!call.current
  const work = useAssistantWork({
    generation,
    prior,
    latest,
    call,
    setStatus,
    setShowScope,
    invalidate
  })
  const { live, session, writing, load, receipts } = work
  const runningRef = useRef(live)
  runningRef.current = live
  const graphHost = work.graphHost()
  const graph = useAssistantGraph({ host: graphHost, load: work.loadGraph, memory, setStatus })
  const learning = useAssistantLearning({
    receipts,
    plans,
    snapshot: graph.snapshot,
    memory,
    setMemory,
    setStatus
  })
  function invalidate() {
    retirePlan(generation, abort)
    latest.current = undefined
    setPending('')
  }
  useEffect(() => {
    try {
      setMemory(readPortableMemory() ?? emptyPortableMemory())
    } catch {
      setStatus('偏好文件无效，保留原文件')
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        call.current?.stop('已中断', '应用已进入后台')
      }
    })
    return () => {
      sub.remove()
      call.current?.stop()
      retirePlan(generation, abort)
    }
  }, [])
  async function plan(words: string, sessionId: string) {
    if (!session || !session.scope.length) {
      return null
    }
    invalidate()
    const token = generation.current
    const controller = new AbortController()
    abort.current = controller
    setPending(words)
    setStatus('正在生成只读建议…')
    try {
      const route = chooseAssistantRoute(
        words,
        session.scope,
        memory.routing_stats,
        memory.routing_feedback ?? []
      )
      if (route.kind !== 'selected') {
        setStatus(`${route.reason}。本次没有派工或模型调用。`)
        return null
      }
      const routedScope = route.targets
      await verifyScope(session.client, routedScope, session.eligible, runningRef.current?.itemUid)
      if (token !== generation.current) {
        return null
      }
      const request = plannerInput(sessionId, id(), words, routedScope, memory, prior.current)
      const value = await suggest(
        session.client,
        request,
        routedScope,
        revision.current + 1,
        controller.signal
      )
      if (token !== generation.current) {
        return null
      }
      value.routeReason = route.reason
      value.routeBasis = route.candidates.find((entry) => entry.botId === route.botId)?.basis
      if (value.target) {
        await verifyScope(
          session.client,
          [value.target],
          session.eligible,
          runningRef.current?.itemUid
        )
      }
      if (token !== generation.current) {
        return null
      }
      revision.current = value.revision
      if (value.target) {
        prior.current = value
      }
      latest.current = value
      setPlans((list) => [value, ...list])
      setStatus(value.blocked ?? '只读建议 · 已有任务不会自动变更')
      return `${value.decision.goal}。${value.decision.rationale}`
    } catch (e) {
      if (token === generation.current) {
        setStatus(failure(e))
      }
      return null
    } finally {
      if (token === generation.current) {
        setPending('')
      }
    }
  }
  function authorize(voice: boolean) {
    if (!session || !session.scope.length) {
      load()
      return
    }
    if (!voice && !text.trim()) {
      return
    }
    const style = memory.confirmed_preferences.style
    const words = voice
      ? `通话中每次停顿后自动发送转写，最多 ${
          CALL_TURNS
        } 句或五分钟。音频只到配对电脑。本机语音读回时，点打断再说。`
      : '仅发送本次输入，调用一次。'
    ask(
      '授权本次只读建议',
      `${words}\n${
        PLANNER
      } 使用电脑已有 ChatGPT 订阅，消耗额度，单价未知。仅发送本句、上一版目标、已确认的简短风格和以下标题及日期。请勿说出隐私。\n${session.scope
        .map((t) => t.item.title.slice(0, 160))
        .join('\n')}\n风格 · ${style ?? '默认'}`,
      voice ? '开始通话' : '给我建议',
      () => {
        if (call.current || writing.current) {
          return
        }
        setShowScope(false)
        if (!voice) {
          void plan(text.trim(), id())
          setText('')
          return
        }
        invalidate()
        const c = new AssistantCall(session.client, mic, reader, id(), {
          view: setAudio,
          turn: plan,
          end: () => {
            if (call.current === c) {
              call.current = null
              abort.current?.abort()
              generation.current++
              setPending('')
              if (!latest.current) {
                setStatus('通话结束，未提交执行。可改用文字。')
              }
            }
          }
        })
        call.current = c
        setAudio({
          state: '连接中',
          turn: 0,
          model: '',
          note: '',
          reading: false,
          muted: false,
          transcript: ''
        })
        setStatus('正在连接本地识别器…')
        void c.begin()
      }
    )
  }
  function startGraphCall() {
    if (call.current || writing.current || !graphHost) {
      setStatus('请先连接一台项目电脑。')
      return
    }
    ask(
      '开始任务通话？',
      '语音发到配对电脑做本地转写。助理按项目和职责预览分工，确认派工前不会联系 Bot。',
      '开始通话',
      () => {
        if (call.current || writing.current || graphHost.client.getState() !== 'connected') {
          return
        }
        const c = new AssistantCall(graphHost.client, mic, reader, id(), {
          view: setAudio,
          turn: (words) =>
            graph.compose(words.replace(/^(?:改口|修改)[，,：:\s]*/, ''), graph.active),
          end: () => {
            if (call.current === c) {
              call.current = null
              graph.discardPendingPreview()
              setAudio(undefined)
            }
          }
        })
        call.current = c
        setAudio({
          state: '连接中',
          turn: 0,
          model: '',
          note: '',
          reading: false,
          muted: false,
          transcript: ''
        })
        void c.begin()
      }
    )
  }
  return {
    ...work,
    graph,
    startGraphCall,
    correct: learning.correct,
    memory,
    setMemory,
    showScope,
    setShowScope,
    status,
    setStatus,
    text,
    setText,
    audio,
    plans,
    pending,
    call,
    prior,
    latest,
    inCall,
    invalidate,
    authorize
  }
}
