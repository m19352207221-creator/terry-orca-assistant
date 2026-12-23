import { useMemo, useState, type ReactNode } from 'react'
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from 'react-native'
import {
  ArrowRight,
  ChevronLeft,
  CircleCheck,
  Download,
  ShieldCheck,
  Sparkles,
  Upload
} from 'lucide-react-native'
import {
  prepareAssistantTurn,
  type AssistantEvidence,
  type PortableMemory
} from './native-assistant-policy'
import type { AssistantReceipt } from './assistant-service'
import type { AssistantBridgeResponse } from './assistant-response-bridge'

export type NativeAssistantHomeProps = {
  available: boolean
  evidence: readonly AssistantEvidence[]
  memory: PortableMemory
  response: AssistantBridgeResponse | null
  responseHistory: readonly AssistantBridgeResponse[]
  receipt: AssistantReceipt | null
  receiptHistory: readonly AssistantReceipt[]
  onBack: () => void
  onCancelReceipt: () => void
  onConfirmPreference: (key: string, value: string) => void
  onConfirmPlan: () => void
  onExportMemory: () => void
  onImportMemory: () => void
  onOpenChat: (draft: string, requestId: string) => void
  onPauseReceipt: () => void
  onRetryReceipt: () => void
}

const ink = '#182f2c'
const green = '#115d51'
const light = '#d4f6d5'
const muted = '#64746f'
const border = '#dce7df'

function ActionButton({
  children,
  onPress,
  disabled = false
}: {
  children: ReactNode
  onPress: () => void
  disabled?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, { opacity: disabled ? 0.45 : pressed ? 0.72 : 1 }]}
    >
      {children}
    </Pressable>
  )
}

export function NativeAssistantHome({
  available,
  evidence,
  memory,
  response,
  receipt,
  receiptHistory,
  onBack,
  responseHistory,
  onCancelReceipt,
  onConfirmPreference,
  onConfirmPlan,
  onExportMemory,
  onImportMemory,
  onOpenChat,
  onPauseReceipt,
  onRetryReceipt
}: NativeAssistantHomeProps) {
  const [text, setText] = useState('')
  const [preferenceKey, setPreferenceKey] = useState('')
  const [preferenceValue, setPreferenceValue] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const evidenceBody = useMemo(
    () =>
      evidence.length
        ? evidence
            .map(
              (item) =>
                '- #' +
                item.number +
                ' ' +
                item.title +
                '（状态 ' +
                item.status +
                '，更新时间 ' +
                new Date(item.updatedAt).toISOString() +
                '）'
            )
            .join('\n')
        : '没有可用的近期开放事项。暂停、关闭或过期事项已排除。',
    [evidence]
  )
  const submit = () => {
    setSubmitted(true)
    const requestId = 'assistant-' + Date.now().toString(36)
    onOpenChat(prepareAssistantTurn(text, evidenceBody, requestId).draft, requestId)
  }
  const confirmPreference = () => {
    if (!preferenceKey.trim() || !preferenceValue.trim()) return
    onConfirmPreference(preferenceKey.trim(), preferenceValue.trim())
    setPreferenceKey('')
    setPreferenceValue('')
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.screen}
    >
      <View style={styles.bar}>
        <Pressable
          accessibilityLabel="返回"
          accessibilityRole="button"
          onPress={onBack}
          style={styles.back}
        >
          <ChevronLeft size={26} color={ink} />
        </Pressable>
        <View style={styles.logo}>
          <Sparkles size={19} color={light} />
        </View>
        <Text style={styles.title}>个人助理</Text>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <View style={styles.heroLine}>
            <Sparkles size={18} color={light} />
            <Text style={styles.kicker}>Orca 原生主聊天</Text>
          </View>
          <Text style={styles.heroTitle}>只用一个入口交代工作</Text>
          <Text style={styles.heroBody}>
            先给一条基于近期事项的建议。只有你明确说“就这个”或“开始执行”时，主聊天才会继续执行。
          </Text>
        </View>
        <View style={styles.card}>
          <View style={styles.row}>
            <ShieldCheck size={18} color={green} />
            <Text style={styles.bold}>本次允许的依据</Text>
          </View>
          <Text style={styles.body}>{evidenceBody}</Text>
          <Text style={styles.hint}>
            暂停、取消、完成和暂时隐藏的事项已排除。原始内容不会自动发送。
          </Text>
        </View>
        <View style={styles.composer}>
          <TextInput
            accessibilityLabel="告诉个人助理"
            multiline
            onChangeText={(value) => {
              setText(value)
              setSubmitted(false)
            }}
            placeholder="例如：我只有十分钟，接着上次的事，你建议做什么？"
            placeholderTextColor="#8b9a94"
            style={styles.input}
            value={text}
          />
          <ActionButton disabled={!available || submitted} onPress={submit}>
            <Text style={styles.actionText}>
              {submitted ? '已交给 Orca 主聊天' : '让主聊天理解'}
            </Text>
            <ArrowRight size={18} color={ink} />
          </ActionButton>
          {!available && <Text style={styles.hint}>当前没有可用的已配对主聊天，已保持只读。</Text>}
          <Text style={styles.hint}>
            模型和执行状态由 Orca 主聊天回显。模型不可用、超时或权限不足时只保留建议，不会静默派工。
          </Text>
        </View>
        {response && (
          <View style={styles.card}>
            <View style={styles.row}>
              <ShieldCheck size={18} color={green} />
              <Text style={styles.bold}>结构化计划与运行回执</Text>
            </View>
            {response.status === 'waiting' && (
              <Text style={styles.body}>正在等待主聊天返回计划，尚未执行。</Text>
            )}
            {response.status === 'plan' && (
              <>
                <Text style={styles.body}>模型：{response.modelLabel}</Text>
                <Text style={styles.body}>目标：{response.plan.goal}</Text>
                <Text style={styles.body}>理由：{response.plan.rationale}</Text>
                <Text style={styles.hint}>
                  引用：{response.evidenceRefs.join(', ') || '无'} · 候选 Bot：
                  {response.plan.candidate_bot.name} · 调用量：
                  {String(response.plan.expected_calls)} · 费用：
                  {response.plan.expected_cost}
                </Text>
                <Text style={styles.hint}>
                  副作用：{response.plan.side_effects.join('；') || '无'}
                </Text>
                {!receipt && (
                  <ActionButton onPress={onConfirmPlan}>
                    <Text style={styles.actionText}>确认并执行</Text>
                  </ActionButton>
                )}
              </>
            )}
            {(response.status === 'failed' ||
              response.status === 'parse-failed' ||
              response.status === 'timeout') && (
              <Text style={styles.body}>
                {response.status === 'parse-failed' ? '计划解析失败：' : ''}
                {response.error}
              </Text>
            )}
            {receipt && (
              <>
                <Text style={styles.body}>
                  状态：{receipt.state} · 模型：{receipt.model} · request：{receipt.requestId}
                </Text>
                <Text style={styles.hint}>
                  事项：{receipt.itemUid} · 宿主 event：{receipt.eventId ?? '等待回执'}
                </Text>
                {receipt.reason && <Text style={styles.hint}>原因：{receipt.reason}</Text>}
                {(receipt.state === 'queued' || receipt.state === 'running') && (
                  <View style={styles.memoryActions}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={onPauseReceipt}
                      style={styles.memoryButton}
                    >
                      <Text style={styles.memoryButtonText}>暂停</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      onPress={onCancelReceipt}
                      style={styles.memoryButton}
                    >
                      <Text style={styles.memoryButtonText}>取消</Text>
                    </Pressable>
                  </View>
                )}
                {(receipt.state === 'failed' || receipt.state === 'canceled') && (
                  <ActionButton onPress={onRetryReceipt}>
                    <Text style={styles.actionText}>重试</Text>
                  </ActionButton>
                )}
              </>
            )}
            {receiptHistory.length > 0 && (
              <Text style={styles.hint}>已保留 {receiptHistory.length} 个旧计划或回执版本。</Text>
            )}
            {responseHistory.length > 0 && (
              <Text style={styles.hint}>已保留 {responseHistory.length} 个旧模型计划版本。</Text>
            )}
          </View>
        )}
        <View style={styles.card}>
          <View style={styles.row}>
            <ShieldCheck size={18} color={green} />
            <Text style={styles.bold}>可移植个人偏好</Text>
          </View>
          <Text style={styles.hint}>
            当前已确认 {Object.keys(memory.confirmed_preferences).length} 条。临时改口不会写入这里。
          </Text>
          <TextInput
            accessibilityLabel="偏好键"
            onChangeText={setPreferenceKey}
            placeholder="偏好键，例如 writing.tone"
            placeholderTextColor="#8b9a94"
            style={styles.singleInput}
            value={preferenceKey}
          />
          <TextInput
            accessibilityLabel="偏好内容"
            onChangeText={setPreferenceValue}
            placeholder="确认后保存的长期偏好"
            placeholderTextColor="#8b9a94"
            style={styles.singleInput}
            value={preferenceValue}
          />
          <ActionButton
            disabled={!preferenceKey.trim() || !preferenceValue.trim()}
            onPress={confirmPreference}
          >
            <Text style={styles.actionText}>确认并保存偏好</Text>
          </ActionButton>
          <View style={styles.memoryActions}>
            <Pressable
              accessibilityRole="button"
              onPress={onExportMemory}
              style={styles.memoryButton}
            >
              <Download size={16} color={green} />
              <Text style={styles.memoryButtonText}>导出</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={onImportMemory}
              style={styles.memoryButton}
            >
              <Upload size={16} color={green} />
              <Text style={styles.memoryButtonText}>导入并校验</Text>
            </Pressable>
          </View>
        </View>
        <View style={styles.note}>
          <CircleCheck size={18} color={green} />
          <Text style={styles.noteText}>
            询问“建议什么”只会建议。确认后再说“就这个，照刚才的来”。临时改口不会写入长期记忆。
          </Text>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f6f7f4' },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12
  },
  back: { width: 38, height: 40, alignItems: 'center', justifyContent: 'center' },
  logo: {
    width: 34,
    height: 34,
    borderRadius: 12,
    backgroundColor: green,
    alignItems: 'center',
    justifyContent: 'center'
  },
  title: { color: ink, fontSize: 20, fontWeight: '700' },
  content: {
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
    padding: 18,
    gap: 14,
    paddingBottom: 44
  },
  hero: { borderRadius: 22, backgroundColor: '#104b43', padding: 21, gap: 12 },
  heroLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  kicker: { color: light, fontSize: 14, fontWeight: '600' },
  heroTitle: { color: 'white', fontSize: 25, lineHeight: 34, fontWeight: '700' },
  heroBody: { color: '#e2f0e8', fontSize: 15, lineHeight: 24 },
  card: {
    gap: 10,
    padding: 18,
    backgroundColor: 'white',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: border
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bold: { color: ink, fontSize: 16, fontWeight: '700' },
  body: { color: ink, fontSize: 15, lineHeight: 23 },
  composer: {
    gap: 10,
    padding: 15,
    backgroundColor: 'white',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#c9d8ce'
  },
  input: {
    color: ink,
    fontSize: 16,
    lineHeight: 24,
    minHeight: 94,
    maxHeight: 180,
    textAlignVertical: 'top',
    padding: 3
  },
  singleInput: {
    color: ink,
    fontSize: 15,
    minHeight: 44,
    borderWidth: 1,
    borderColor: border,
    borderRadius: 10,
    paddingHorizontal: 10
  },
  action: {
    minHeight: 46,
    borderRadius: 13,
    backgroundColor: light,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8
  },
  actionText: { color: ink, fontSize: 15, fontWeight: '700' },
  memoryActions: { flexDirection: 'row', gap: 10 },
  memoryButton: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6
  },
  memoryButtonText: { color: green, fontSize: 14, fontWeight: '600' },
  hint: { color: muted, fontSize: 13, lineHeight: 20 },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 4 },
  noteText: { flex: 1, color: muted, fontSize: 13, lineHeight: 20 }
})
