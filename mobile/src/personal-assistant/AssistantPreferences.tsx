import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useState } from 'react'
import { Share, Text, View } from 'react-native'
import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import { writePortableMemory } from './portable-memory'
import { mergePreferences, type PortableMemory } from './native-assistant-policy'
import { routingSummary } from './routing-learning'
import { Button, ask, s } from './assistant-controls'
export function AssistantPreferences({
  memory,
  setMemory,
  setStatus
}: {
  memory: PortableMemory
  setMemory: (v: PortableMemory) => void
  setStatus: (s: string) => void
}) {
  const t = useMobileTranslation()
  const [expanded, setExpanded] = useState(false)
  function save(next: PortableMemory) {
    try {
      writePortableMemory(next)
      setMemory(next)
      setStatus(t('assistant.saved', '已更新本机偏好'))
    } catch {
      setStatus(t('assistant.writeError', '保存失败，请检查设备存储'))
    }
  }
  async function importFile() {
    try {
      const file = await DocumentPicker.getDocumentAsync({
        type: 'application/json',
        copyToCacheDirectory: true
      })
      if (file.canceled || !file.assets[0]) {
        return
      }
      const source = new File(file.assets[0].uri)
      if (source.size > 16384) {
        throw new Error('偏好文件过大')
      }
      const next = mergePreferences(memory, source.textSync())
      ask('确认导入个人偏好', JSON.stringify(next.confirmed_preferences), '确认导入', () =>
        save(next)
      )
    } catch {
      setStatus(t('assistant.conflict', '文件来源、字段或偏好冲突，原设置保持不变。'))
    }
  }
  return (
    <>
      <Button
        label={
          t('assistant.preferences', '个人偏好 · ') +
          (memory.confirmed_preferences.style ?? t('assistant.unset', '未设置'))
        }
        onPress={() => setExpanded(!expanded)}
      />
      {expanded && (
        <View style={s.card}>
          <Text style={s.small}>
            {t(
              'assistant.preferenceNote',
              '通话、改口和工作内容都不会写入偏好。仅下次请求使用已确认的风格。'
            )}
          </Text>
          <Text selectable style={s.small}>
            {t('assistant.routingLearning', '自动路由学习')} ·{' '}
            {memory.confirmed_preferences['learning.enabled'] === 'false'
              ? t('assistant.learningPaused', '已暂停')
              : t('assistant.learningEnabled', '已开启')}
          </Text>
          <Text selectable style={s.small}>
            {routingSummary(memory)}
          </Text>
          <Button
            label={
              memory.confirmed_preferences['learning.enabled'] === 'false'
                ? t('assistant.resumeLearning', '恢复自动学习')
                : t('assistant.pauseLearning', '暂停自动学习')
            }
            onPress={() => {
              const next = { ...memory.confirmed_preferences }
              if (next['learning.enabled'] === 'false') {
                delete next['learning.enabled']
              } else {
                next['learning.enabled'] = 'false'
              }
              save({ ...memory, confirmed_preferences: next })
            }}
          />
          <View style={s.row}>
            {['简短', '先说结论', '先给动作'].map((style) => (
              <Button
                key={style}
                label={style}
                onPress={() =>
                  ask(
                    t('assistant.confirmRemember', '记住这个偏好？'),
                    '以后生成建议时使用「' + style + '」。',
                    t('assistant.remember', '记住这个偏好'),
                    () =>
                      save({
                        ...memory,
                        confirmed_preferences: { ...memory.confirmed_preferences, style }
                      })
                  )
                }
              />
            ))}
          </View>
          <View style={s.row}>
            <Button
              label={t('assistant.undo', '撤销风格')}
              onPress={() => {
                const next = { ...memory.confirmed_preferences }
                delete next.style
                save({ ...memory, confirmed_preferences: next })
              }}
            />
            <Button
              label={t('assistant.export', '导出偏好')}
              onPress={() => {
                try {
                  void Share.share({
                    url: writePortableMemory(memory),
                    message: t('assistant.share', 'Orca 个人偏好')
                  }).catch(() => setStatus(t('assistant.shareError', '分享失败')))
                } catch {
                  setStatus(t('assistant.exportError', '导出失败'))
                }
              }}
            />
            <Button label={t('assistant.import', '导入')} onPress={() => void importFile()} />
          </View>
        </View>
      )}
    </>
  )
}
