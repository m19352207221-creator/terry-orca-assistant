import { useRef, useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { randomSecureBytes } from '../platform/random-secure-bytes'
import { useDictationCapture } from '../platform/audio-capture/dictation-capture'
import { readPortableMemory, writePortableMemory } from './portable-memory'
import { emptyPortableMemory } from './native-assistant-policy'
import { AssistantCall, type CallView } from './live-call'
import { reader } from './reader'
import { ask } from './assistant-controls'
import { useAssistantWork } from './use-assistant-work'
import { suggest, plannerInput, failure, verifyScope, type Proposal } from './call-plan'
import { PLANNER, CALL_TURNS } from '../../../src/shared/rpc-contract/speech/assistant-call'
import { chooseAssistantRoute } from './assistant-routing'
import { recordRoutingOutcome } from './routing-learning'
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
  const learningSeen = useRef(new Set<string>())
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
  function invalidate() {
    generation.current++
    abort.current?.abort()
    latest.current = undefined
    setPending('')
  }
  useEffect(() => {
    let nextMemory = memory
    let changed = false
    for (const receipt of receipts) {
      if (
        !['succeeded', 'failed', 'canceled'].includes(receipt.state) ||
        learningSeen.current.has(receipt.requestId)
      ) {
        continue
      }
      const planForReceipt = plans.find((plan) => plan.requestId === receipt.requestId)
      if (!planForReceipt?.target) {
        continue
      }
      learningSeen.current.add(receipt.requestId)
      nextMemory = recordRoutingOutcome(
        nextMemory,
        {
          version: 1,
          revision: planForReceipt.revision,
          goal: planForReceipt.decision.goal,
          rationale: planForReceipt.decision.rationale,
          references: [
            {
              uid: planForReceipt.target.item.uid,
              number: planForReceipt.target.item.number,
              title: planForReceipt.target.item.title
            }
          ],
          candidate_bot: {
            id: planForReceipt.target.item.owner.botId,
            name: planForReceipt.target.bot
          },
          model: { name: planForReceipt.model, calls: 'unknown', cost: planForReceipt.cost },
          expected_calls: 'unknown',
          expected_cost: planForReceipt.cost,
          side_effects: [],
          requires_confirmation: true
        },
        receipt
      )
      changed = true
    }
    if (changed && nextMemory !== memory) {
      setMemory(nextMemory)
      try {
        writePortableMemory(nextMemory)
      } catch {
        setStatus('路由学习记录未能保存，仍保留当前结果')
      }
    }
  }, [receipts, plans, memory, setStatus])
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
      abort.current?.abort()
      generation.current++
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
      const route = chooseAssistantRoute(words, session.scope, memory.routing_stats)
      if (route.kind !== 'selected') {
        setStatus(route.reason + '。本次没有派工或模型调用。')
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
      return value.decision.goal + '。' + value.decision.rationale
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
      ? '通话中每次停顿后自动发送转写，最多 ' +
        CALL_TURNS +
        ' 句或五分钟。音频只到配对电脑。本机语音读回时，点打断再说。'
      : '仅发送本次输入，调用一次。'
    ask(
      '授权本次只读建议',
      words +
        '\n' +
        PLANNER +
        ' 使用电脑已有 ChatGPT 订阅，消耗额度，单价未知。仅发送本句、上一版目标、已确认的简短风格和以下标题及日期。请勿说出隐私。\n' +
        session.scope.map((t) => t.item.title.slice(0, 160)).join('\n') +
        '\n风格 · ' +
        (style ?? '默认'),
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
  return {
    ...work,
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
