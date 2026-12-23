import { requireOptionalNativeModule } from 'expo-modules-core'
import type { Reader } from './live-call'
const audio = requireOptionalNativeModule<{
  useAssistantAudio?: (active: boolean) => void
  stopAssistantReply?: () => void
  readAssistantReply?: (text: string) => Promise<boolean>
}>('ExpoTwoWayAudio')
export const reader: Reader = {
  enable: (on) => audio?.useAssistantAudio?.(on),
  stop: () => audio?.stopAssistantReply?.(),
  speak: async (text) => audio?.readAssistantReply?.(text) ?? false
}
