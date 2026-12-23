import { Alert } from 'react-native'
import { useEffect, useState } from 'react'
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
  type AssistantEvidence
} from '../src/personal-assistant/native-assistant-policy'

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

  const openChat = (draft: string) => {
    if (!row) {
      Alert.alert('主聊天当前不可用', '请先在 Orca 中连接一台电脑，或检查已配对的 Bot。')
      return
    }
    openBotHome({ pairedHostId: row.pairedHostId, executionHost: row.executionHost }, row.bot, {
      homeDraft: draft
    })
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f6f7f4' }}>
      <NativeAssistantHome
        available={row !== undefined}
        evidence={evidence}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        onOpenChat={openChat}
      />
    </SafeAreaView>
  )
}
