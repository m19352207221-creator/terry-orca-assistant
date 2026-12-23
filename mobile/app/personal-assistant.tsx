import { SafeAreaView } from 'react-native-safe-area-context'
import { NativeAssistantHome } from '../src/personal-assistant/NativeAssistantHome'

export default function PersonalAssistantRoute() {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#f4f5ef' }}>
      <NativeAssistantHome />
    </SafeAreaView>
  )
}
