import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { publicComparisonForPhone } from '../../mobile/src/personal-assistant/public-comparison-service'
import { RuntimeClient } from '../cli/runtime/client'
import { createNodeServiceEnvironment } from '../main/backend/node-service-environment'
import { readPublicComparisonEvidence } from '../main/bots/assistant-public-comparison-source'
import { resolveOrcadPath } from '../main/orcad/host-runtime/orcad-app-paths'
import { createProfileStateStore } from '../main/persistence/profile-state/startup/profile-state-store-factory'
import { OrcaRuntimeService } from '../main/runtime/orca-runtime'
import { BOT_LIST_METHOD } from '../main/runtime/rpc/methods/bots-list'
import { STATUS_METHODS } from '../main/runtime/rpc/methods/host-management/status'
import { SPEECH_METHODS } from '../main/runtime/rpc/methods/speech/speech'
import { OrcaRuntimeRpcServer } from '../main/runtime/rpc/server/runtime-rpc'
import { setAppEnvironment } from '../shared/app-lifecycle/app-environment'
import type { Bot } from '../shared/bot-types'
import { RemoteRuntimeSharedControlConnection } from '../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import { pairedRuntimeConnectionFromOffer } from '../shared/remote-runtime/pairing/paired-runtime-connection'
import { parsePairingCode } from '../shared/remote-runtime/pairing/pairing'
import { restrictWindowsDirectoryAsync } from '../shared/secure-storage/secure-path-windows-acl'
import { isAgentChatPermissionMode } from '../shared/agent-launch/permissions/agent-chat-permission-values'

async function inspectLocalComparisonTarget() {
  const client = new RuntimeClient(undefined, 5_000, null, null)
  const { result } = await client.call<{ bots: Bot[]; botsEnabled?: boolean }>('bots.list')
  const matches = result.bots.filter(({ name }) => name === '\u9a8c\u6536-Bot')
  const target = matches.length === 1 ? matches[0] : undefined
  const model = target?.launch?.model
  return {
    matches: matches.length,
    botsEnabled: result.botsEnabled === true,
    dsh: target?.agent === 'dsh',
    model: model && /^[a-z\d./:_-]{1,128}$/i.test(model) ? model : null,
    permissionMode: isAgentChatPermissionMode(target?.permissionMode)
      ? target.permissionMode
      : null,
    paused: target ? target.paused === true : null,
    ownerOnly: target
      ? !target.shareViewer && !target.shares?.length && !target.members.length
      : null,
    hasHome: Boolean(target?.chatSessionId)
  }
}

async function runPublicComparisonPreflight(userDataPath: string) {
  if (process.platform === 'win32' && !(await restrictWindowsDirectoryAsync(userDataPath))) {
    throw new Error('public_comparison_profile_acl_unavailable')
  }
  const environment = createNodeServiceEnvironment({
    getPath: (name) => {
      if (name === 'userData') {
        return userDataPath
      }
      return name === 'logs' ? join(userDataPath, 'logs') : resolveOrcadPath(name)
    },
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-assistant-preflight',
    isPackaged: () => false
  })
  setAppEnvironment(environment.environment)
  const { store } = createProfileStateStore({
    userDataPath,
    profileId: randomUUID(),
    dataFile: join(userDataPath, 'orca-data.json'),
    databaseFile: join(userDataPath, 'orca-state.sqlite')
  })
  const runtime = new OrcaRuntimeService(store)
  runtime.markHeadlessServer()
  const method = SPEECH_METHODS.find(({ name }) => name === 'speech.assistant.publicComparison')
  if (!method) {
    throw new Error('public_comparison_rpc_unavailable')
  }
  // This host has no PTY provider, agent dispatcher, or general-purpose RPC routes.
  const rpc = new OrcaRuntimeRpcServer({
    runtime,
    userDataPath,
    enableWebSocket: true,
    wsPort: 0,
    pinnedBindHost: '127.0.0.1',
    methods: [...STATUS_METHODS, BOT_LIST_METHOD, method]
  })
  try {
    await rpc.start()
    const offer = await rpc.createMobilePairingOffer({
      address: '127.0.0.1',
      connectionMode: 'local-only',
      exposure: 'as-bound',
      reach: 'this-computer',
      offerTtlMs: 60_000,
      name: 'Public comparison preflight'
    })
    if (!offer.available) {
      throw new Error(`public_comparison_pairing_${offer.reason}`)
    }
    const paired = parsePairingCode(offer.pairingUrl)
    if (!paired || new URL(paired.endpoint).hostname !== '127.0.0.1') {
      throw new Error('public_comparison_pairing_not_loopback')
    }
    const phone = new RemoteRuntimeSharedControlConnection(pairedRuntimeConnectionFromOffer(paired))
    try {
      const status = await phone.request<{ runtimeId: string }>(
        'status.get',
        { probe: true },
        10_000
      )
      if (!status.ok || status.result.runtimeId !== runtime.getRuntimeId()) {
        throw new Error('public_comparison_pairing_probe_failed')
      }
      const requestId = randomUUID()
      const refusal = 'public_comparison_grant_unavailable'
      for (const action of ['preview', 'status'] as const) {
        try {
          await publicComparisonForPhone(
            {
              sendRequest: (method, params, options) =>
                phone.request(method, params, options?.timeoutMs ?? 10_000)
            },
            { action, requestId }
          )
          throw new Error('public_comparison_unexpected_admission')
        } catch (error) {
          if (!(error instanceof Error) || error.message !== refusal) {
            throw error
          }
        }
      }
      return {
        transport: 'paired-mobile-loopback',
        requestId,
        refusal,
        refusedActions: ['preview', 'status'],
        publicEvidence: await readPublicComparisonEvidence()
      }
    } finally {
      phone.close()
    }
  } finally {
    await rpc.stop()
    await store.freezeWritesAsync()
    environment.runQuitHandlers()
  }
}

async function main(mode?: string) {
  if (mode === '--inspect-local-target') {
    console.log(JSON.stringify(await inspectLocalComparisonTarget(), null, 2))
    return
  }
  if (mode !== undefined) {
    throw new Error('public_comparison_preflight_unknown_mode')
  }
  const profile = await mkdtemp(join(tmpdir(), 'orca-public-comparison-'))
  try {
    console.log(JSON.stringify(await runPublicComparisonPreflight(profile), null, 2))
  } finally {
    await rm(profile, { recursive: true, force: true })
  }
}

if (require.main === module) {
  void main(process.argv[2]).catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
  })
}
