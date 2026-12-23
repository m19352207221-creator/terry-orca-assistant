import { Share } from 'react-native'
import { File, Paths } from 'expo-file-system'
import type { ChecklistArtifact } from '../../../src/shared/rpc-contract/speech/assistant-call'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { Button } from './assistant-controls'
import { checkContent } from './local-checklist'

export function ChecklistExport({
  file,
  notice
}: {
  file: ChecklistArtifact
  notice: (s: string) => void
}) {
  const t = useMobileTranslation()
  async function save() {
    try {
      checkContent(file, file.content)
      const copy = new File(Paths.cache, file.name)
      if (!copy.exists) {
        copy.create({ overwrite: false })
        copy.writeSync(file.content)
      }
      checkContent(file, copy.textSync())
      await Share.share({ url: copy.uri })
    } catch {
      notice(t('assistant.exportFileFailed', '无法校验或导出文件，正文仍可复制。'))
    }
  }
  return <Button label={t('assistant.exportFile', '保存清单文件')} onPress={() => void save()} />
}
