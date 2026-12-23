import { Alert, Pressable, StyleSheet, Text } from 'react-native'
export function Button({
  label,
  onPress,
  primary = false,
  disabled = false
}: {
  label: string
  onPress: () => void
  primary?: boolean
  disabled?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        primary && s.primary,
        (disabled || pressed) && { opacity: 0.5 }
      ]}
    >
      <Text style={[s.btnText, primary && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  )
}
export function ask(title: string, body: string, action: string, go: () => void) {
  Alert.alert(title, body, [
    { text: '返回', style: 'cancel' },
    { text: action, onPress: go }
  ])
}

export const s = StyleSheet.create({
  page: { padding: 18, gap: 14, paddingBottom: 58 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 9 },
  card: { backgroundColor: '#fff', borderRadius: 22, padding: 18, gap: 13 },
  button: {
    minHeight: 44,
    justifyContent: 'center',
    backgroundColor: '#e0e9df',
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 15
  },
  primary: { backgroundColor: '#12604f' },
  btnText: { fontSize: 15, fontWeight: '600', color: '#124b42' },
  title: { fontSize: 29, fontWeight: '700', color: '#19352e', paddingTop: 12 },
  input: { fontSize: 18, minHeight: 80, textAlignVertical: 'top', color: '#172e27', padding: 6 },
  heading: { fontSize: 21, fontWeight: '600', lineHeight: 30, color: '#162f27' },
  body: { fontSize: 16, lineHeight: 25, color: '#243c35' },
  small: { fontSize: 13, lineHeight: 20, color: '#53655e' },
  meta: { fontSize: 14, lineHeight: 22, fontWeight: '600', color: '#12604f' }
})
