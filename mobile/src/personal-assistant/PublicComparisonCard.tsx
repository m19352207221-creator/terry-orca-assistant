import { useRef, useState } from 'react'
import { Text, View } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomV4Uuid } from '../platform/random-v4-uuid'
import { useRpcClientContext } from '../transport/connection/client-context'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type {
  PublicComparisonInput,
  PublicComparisonReply
} from '../../../src/shared/rpc-contract/speech/public-comparison'
import { ask, Button, s } from './assistant-controls'
import { publicComparisonForPhone } from './public-comparison-service'

export function PublicComparisonCard() {
  const t = useMobileTranslation()
  const connections = useRpcClientContext()
  const [receipt, setReceipt] = useState<PublicComparisonReply>()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef<{ requestId: string; client: RpcClient } | null>(null)
  const sending = useRef(false)

  async function send(action: PublicComparisonInput['action'], confirmation?: string) {
    if (sending.current) {
      return
    }
    sending.current = true
    setBusy(true)
    try {
      if (!active.current) {
        const hosts = connections
          .getAllClients()
          .filter(({ client }) => client.getState() === 'connected')
        const host = hosts.length === 1 ? hosts[0] : undefined
        if (!host) {
          setStatus(t('assistant.publicComparisonOneHost', '请仅连接用于验收的宿主。'))
          return
        }
        const key = `assistant-public-comparison:${host.hostId}`
        const saved = await AsyncStorage.getItem(key)
        const requestId = saved ?? randomV4Uuid()
        if (!saved) {
          await AsyncStorage.setItem(key, requestId)
        }
        active.current = { client: host.client, requestId }
      }
      const chosen = active.current
      const next = await publicComparisonForPhone(chosen.client, {
        action,
        confirmation,
        requestId: chosen.requestId
      })
      setReceipt(next)
      setStatus('')
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      const reason = /public_comparison_[a-z_]+/.exec(message)?.[0]
      setStatus(reason ?? t('assistant.publicComparisonUnavailable', '无法核对公开提交任务状态。'))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }

  function confirm() {
    if (receipt?.state !== 'preview') {
      return
    }
    const { confirmation } = receipt
    ask(
      t('assistant.publicComparisonConfirm', '确认只比对这两条公开提交标题？'),
      receipt.commits.map(({ sha, title }) => `${sha.slice(0, 8)} ${title}`).join('\n') +
        '\n' +
        t('assistant.publicComparisonBudget', '验收-Bot 只收到以上标题和提交标识。外部预算为 0。'),
      t('assistant.publicComparisonSend', '确认发出'),
      () => void send('confirm', confirmation)
    )
  }

  const pending = receipt?.state === 'running' || receipt?.state === 'unknown' || !!status
  const states = {
    running: t('assistant.publicComparisonRunning', '任务已登记，等待答复'),
    unknown: t('assistant.publicComparisonUnknown', '任务已登记，交付状态未知'),
    answered: t('assistant.publicComparisonAnswered', '已收到答复'),
    failed: t('assistant.publicComparisonFailed', '任务结束，未收到可核实答复'),
    paused: t('assistant.publicComparisonPaused', '已暂停'),
    canceled: t('assistant.publicComparisonCanceled', '已取消')
  }
  function stop(action: 'pause' | 'cancel') {
    ask(
      action === 'pause' ? states.paused : states.canceled,
      t('assistant.publicComparisonStopBody', '宿主会请求停止，迟到答复不会写入回执。'),
      t('assistant.publicComparisonStopConfirm', '确认停止'),
      () => void send(action)
    )
  }

  return (
    <View style={s.card}>
      <View style={s.row}>
        {!receipt && (
          <Button
            disabled={busy}
            label={t('assistant.publicComparisonPreview', '预览公开提交比对')}
            onPress={() => void send('preview')}
          />
        )}
        {receipt?.state === 'preview' && (
          <Button
            disabled={busy}
            label={t('assistant.publicComparisonSend', '确认发出')}
            onPress={confirm}
          />
        )}
        {pending && (
          <Button
            disabled={busy}
            label={t('assistant.publicComparisonStatus', '核对回执')}
            onPress={() => void send('status')}
          />
        )}
        {receipt?.state === 'running' && (
          <>
            <Button
              disabled={busy}
              label={t('assistant.publicComparisonPause', '暂停')}
              onPress={() => stop('pause')}
            />
            <Button
              disabled={busy}
              label={t('assistant.publicComparisonCancel', '取消')}
              onPress={() => stop('cancel')}
            />
          </>
        )}
      </View>
      {status ? <Text style={s.meta}>{status}</Text> : null}
      {receipt && (
        <Text style={s.meta} selectable>
          {receipt.requestId}
        </Text>
      )}
      {receipt?.state === 'preview' &&
        receipt.commits.map(({ sha, title }) => (
          <Text style={s.body} key={sha} selectable>
            {sha.slice(0, 8)} {title}
          </Text>
        ))}
      {receipt && receipt.state !== 'preview' && (
        <Text style={s.body}>{states[receipt.state]}</Text>
      )}
      {receipt?.state === 'answered' && (
        <Text style={s.body} selectable>
          {[receipt.eventId, ...receipt.answer.findings].join('\n')}
        </Text>
      )}
    </View>
  )
}
