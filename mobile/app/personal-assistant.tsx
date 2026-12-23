import { Alert, Share } from 'react-native'
import { useEffect, useRef, useState } from 'react'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useMobileHomeData } from '../src/home/use-mobile-home-data'
import { useOpenBotHome, botPlaceClient } from '../src/bots/use-open-bot-home'
import type { HomeBotRow } from '../src/home/bots/home-bot-rows'
import { NativeAssistantHome } from '../src/personal-assistant/NativeAssistantHome'
import { useRpcClientContext } from '../src/transport/connection/client-context'
import { readBotItems } from '../src/bots/items/bot-item-operations'
import {
  allowedEvidence,
  emptyPortableMemory,
  importPortableMemory,
  type AssistantEvidence
} from '../src/personal-assistant/native-assistant-policy'
import { readPortableMemory, writePortableMemory } from '../src/personal-assistant/portable-memory'
import {
  createOrcaAssistantService,
  type AssistantReceipt,
  type AssistantService
} from '../src/personal-assistant/assistant-service'
import {
  subscribeAssistantResponse,
  type AssistantBridgeResponse
} from '../src/personal-assistant/assistant-response-bridge'

function assistantRow(rows: readonly HomeBotRow[]) {
  return rows.find(
    (row): row is Extract<HomeBotRow, { kind: 'bot' }> =>
      row.kind === 'bot' && !row.offline && !row.bot.paused
  )
}

export default function PersonalAssistantRoute() {
  const router = useRouter()
  const data = useMobileHomeData({ readAllBotAsks: false })
  const connections = useRpcClientContext()
  const openBotHome = useOpenBotHome({ standalone: true })
  const row = assistantRow(data.bots.rows)
  const [evidence, setEvidence] = useState<AssistantEvidence[]>([])
  const [memory, setMemory] = useState(emptyPortableMemory)
  const [response, setResponse] = useState<AssistantBridgeResponse | null>(null)
  const [responseHistory, setResponseHistory] = useState<AssistantBridgeResponse[]>([])
  const [receipt, setReceipt] = useState<AssistantReceipt | null>(null)
  const [receiptHistory, setReceiptHistory] = useState<AssistantReceipt[]>([])
  const serviceRef = useRef<AssistantService | null>(null)
  const stopBridgeRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    try {
      const saved = readPortableMemory()
      if (saved) setMemory(saved)
    } catch {
      Alert.alert('偏好文件不可用', '记忆文件未通过校验，已保持当前偏好不变。')
    }
  }, [])

  useEffect(
    () => () => {
      stopBridgeRef.current?.()
    },
    []
  )

  useEffect(() => {
    let current = true
    if (!row) {
      setEvidence([])
      return () => {
        current = false
      }
    }
    const paired = connections
      .getAllClients()
      .find((entry) => entry.hostId === row.pairedHostId)?.client
    if (!paired) {
      setEvidence([])
      return () => {
        current = false
      }
    }
    const scoped = botPlaceClient(paired, row)
    void readBotItems(scoped, row.bot.id, { closedOnly: false }).then((result) => {
      if (!current || result.kind !== 'read') return
      setEvidence(allowedEvidence(result.value.items))
    })
    return () => {
      current = false
    }
  }, [connections, row])

  const openChat = (draft: string, requestId: string) => {
    if (!row || !row.bot.chatSessionId) {
      Alert.alert('主聊天当前不可用', '请先在 Orca 中连接一台电脑，或检查已配对的 Bot。')
      return
    }
    const paired = connections
      .getAllClients()
      .find((entry) => entry.hostId === row.pairedHostId)?.client
    if (!paired) {
      Alert.alert('连接不可用', '个人助理保持只读，没有发送计划。')
      return
    }
    const scoped = botPlaceClient(paired, row)
    if (response && response.status !== 'waiting') {
      setResponseHistory((current) => [...current, response])
    }
    stopBridgeRef.current?.()
    serviceRef.current = createOrcaAssistantService(scoped, { cancelTakesNoReason: false })
    stopBridgeRef.current = subscribeAssistantResponse(
      scoped,
      {
        agent: row.bot.agent,
        sessionId: row.bot.chatSessionId,
        requestId,
        evidence: {
          evidence,
          candidateBot: { id: row.bot.id, name: row.bot.name },
          model: { name: 'unknown', calls: 'unknown', cost: 'unknown' }
        }
      },
      { onUpdate: setResponse }
    )
    setReceipt(null)
    openBotHome({ pairedHostId: row.pairedHostId, executionHost: row.executionHost }, row.bot, {
      homeDraft: draft
    })
  }

  const confirmPlan = async () => {
    if (response?.status !== 'plan' || !serviceRef.current) return
    if (receipt) setReceiptHistory((current) => [...current, receipt])
    setReceipt(await serviceRef.current.execute(response.plan, true, response.requestId))
  }

  const pauseReceipt = async () => {
    if (!receipt || !serviceRef.current) return
    setReceipt(await serviceRef.current.pause(receipt))
  }

  const cancelReceipt = async () => {
    if (!receipt || !serviceRef.current) return
    setReceipt(await serviceRef.current.cancel(receipt))
  }

  const retryReceipt = async () => {
    if (!receipt || response?.status !== 'plan' || !serviceRef.current) return
    setReceiptHistory((current) => [...current, receipt])
    setReceipt(await serviceRef.current.retry(response.plan, response.requestId + '-retry'))
  }

  useEffect(() => {
    if (!receipt || !serviceRef.current || !['queued', 'running'].includes(receipt.state)) return
    const timer = setInterval(() => {
      void serviceRef.current?.observe(receipt).then(setReceipt)
    }, 2_000)
    return () => clearInterval(timer)
  }, [receipt])

  const confirmPreference = (key: string, value: string) => {
    const next = {
      ...memory,
      confirmed_preferences: { ...memory.confirmed_preferences, [key]: value }
    }
    try {
      writePortableMemory(next)
      setMemory(next)
    } catch {
      Alert.alert('保存失败', '偏好没有写入，原值仍然保留。')
    }
  }

  const exportMemory = () => {
    try {
      const uri = writePortableMemory(memory)
      void Share.share({ url: uri, message: 'Orca 个人偏好文件' })
    } catch {
      Alert.alert('导出失败', '偏好文件没有生成。')
    }
  }

  const importMemory = async () => {
    const picked = await DocumentPicker.getDocumentAsync({
      type: 'application/json',
      copyToCacheDirectory: true
    })
    if (picked.canceled || !picked.assets[0]) return
    try {
      const parsed = importPortableMemory(new File(picked.assets[0].uri).textSync())
      writePortableMemory(parsed)
      setMemory(parsed)
    } catch {
      Alert.alert('导入被拒绝', '来源、版本或字段冲突未通过校验，原偏好保持不变。')
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f6f7f4' }}>
      <NativeAssistantHome
        available={row !== undefined}
        evidence={evidence}
        memory={memory}
        receipt={receipt}
        receiptHistory={receiptHistory}
        response={response}
        responseHistory={responseHistory}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        onCancelReceipt={() => void cancelReceipt()}
        onConfirmPreference={confirmPreference}
        onConfirmPlan={() => void confirmPlan()}
        onExportMemory={exportMemory}
        onImportMemory={() => void importMemory()}
        onOpenChat={openChat}
        onPauseReceipt={() => void pauseReceipt()}
        onRetryReceipt={() => void retryReceipt()}
      />
    </SafeAreaView>
  )
}
