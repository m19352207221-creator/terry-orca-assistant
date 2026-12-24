import { File, Paths } from 'expo-file-system'
import {
  exportPortableMemory,
  importPortableMemory,
  personalOnly,
  type PortableMemory,
  type PortableMemoryInput
} from './native-assistant-policy'

const memoryFile = () => new File(Paths.document, 'orca-personal-memory.json')

/** Write only a caller-confirmed preference map. Goals and item context are never written here. */
export function writePortableMemory(input: PortableMemoryInput): string {
  const file = memoryFile()
  file.create({ intermediates: true, overwrite: true })
  file.writeSync(
    exportPortableMemory({
      confirmed_preferences: input.confirmed_preferences,
      routing_stats: input.routing_stats,
      routing_feedback: input.routing_feedback
    })
  )
  return file.uri
}

/** Read and validate a portable memory file. Invalid values are rejected by the policy parser. */
export function readPortableMemory(): PortableMemory | null {
  const file = memoryFile()
  if (!file.exists) {
    return null
  }
  return personalOnly(importPortableMemory(file.textSync()))
}
