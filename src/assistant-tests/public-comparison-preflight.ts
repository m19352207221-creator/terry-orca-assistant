import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import {
  homeComparisonForPhone,
  publicComparisonForPhone
} from '../../mobile/src/personal-assistant/public-comparison-service'
import type { UnvalidatedRpcRequestPort } from '../../mobile/src/transport/rpc/unvalidated-rpc-request-port'
import { RuntimeClient } from '../cli/runtime/client'
import { createNodeServiceEnvironment } from '../main/backend/node-service-environment'
import { readPublicComparisonEvidence } from '../main/bots/assistant-public-comparison-source'
import { resolveOrcadPath } from '../main/orcad/host-runtime/orcad-app-paths'
import { createProfileStateStore } from '../main/persistence/profile-state/startup/profile-state-store-factory'
import { OrcaRuntimeService } from '../main/runtime/orca-runtime'
import { BOT_LIST_METHOD } from '../main/runtime/rpc/methods/bots-list'
import { STATUS_METHODS } from '../main/runtime/rpc/methods/host-management/status'
import { publicComparisonMethod } from '../main/runtime/rpc/methods/speech/speech'
import { OrcaRuntimeRpcServer } from '../main/runtime/rpc/server/runtime-rpc'
import { setAppEnvironment } from '../shared/app-lifecycle/app-environment'
import type { Bot } from '../shared/bot-types'
import { RemoteRuntimeSharedControlConnection } from '../shared/remote-runtime/control/remote-runtime-shared-control-connection'
import { pairedRuntimeConnectionFromOffer } from '../shared/remote-runtime/pairing/paired-runtime-connection'
import { parsePairingCode } from '../shared/remote-runtime/pairing/pairing'
import { restrictWindowsDirectoryAsync } from '../shared/secure-storage/secure-path-windows-acl'
import { isAgentChatPermissionMode } from '../shared/agent-launch/permissions/agent-chat-permission-values'
import { HOME_COMPARISON_REQUEST_ID } from '../shared/rpc-contract/speech/public-comparison'
import { createHomeComparisonCarrier } from './home-comparison-carrier'
import { openHomeComparisonLedger, runHomeComparison } from './home-comparison-ledger'
import { readProjectRoutingPreflight } from './project-routing-preflight'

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
    hasHome: Boolean(target?.chatSessionId),
    matchesConfiguredHome:
      target?.chatSessionId === process.env.ORCA_ASSISTANT_HOME_ACCEPTANCE_TARGET
  }
}

async function withPairedPhone<T>(
  userDataPath: string,
  onConnected: (phone: UnvalidatedRpcRequestPort, authorize: () => void) => Promise<T>,
  home?: NonNullable<Parameters<typeof publicComparisonMethod>[0]>
) {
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
  let allowedDeviceId: string | undefined
  const method = publicComparisonMethod(
    home &&
      (async (input, deviceId) => {
        if (allowedDeviceId !== deviceId) {
          throw new Error('public_comparison_home_phone_mismatch')
        }
        return home(input, deviceId)
      })
  )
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
      return await onConnected(
        {
          sendRequest: (method, params, options) =>
            phone.request(method, params, options?.timeoutMs ?? 10_000)
        },
        () => {
          allowedDeviceId = offer.deviceId
        }
      )
    } finally {
      phone.close()
    }
  } finally {
    await rpc.stop()
    await store.freezeWritesAsync()
    environment.runQuitHandlers()
  }
}

async function runPublicComparisonPreflight(profile: string) {
  return withPairedPhone(profile, async (phone) => {
    const requestId = randomUUID()
    const refusal = 'public_comparison_grant_unavailable'
    for (const action of ['preview', 'status'] as const) {
      try {
        await publicComparisonForPhone(phone, { action, requestId })
        throw new Error('public_comparison_unexpected_admission')
      } catch (error) {
        if (!(error instanceof Error) || error.message !== refusal) {
          throw error
        }
      }
    }
    try {
      await homeComparisonForPhone(phone, {
        requestId: HOME_COMPARISON_REQUEST_ID,
        action: 'receipt'
      })
      throw new Error('public_comparison_unexpected_admission')
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'public_comparison_home_disabled') {
        throw error
      }
    }
    return {
      transport: 'paired-mobile-loopback',
      requestId,
      refusal,
      publicEvidence: await readPublicComparisonEvidence()
    }
  })
}

async function runHomePreflight(profile: string, mode: '--home-submit-once' | '--home-receipt') {
  const home = process.env.ORCA_ASSISTANT_HOME_ACCEPTANCE_TARGET
  if (!home || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(home)) {
    throw new Error('public_comparison_home_target_required')
  }
  const carrier = createHomeComparisonCarrier(home)
  const ledgerRoot = join(resolveOrcadPath('appData'), 'orca-fork-acceptance')
  await mkdir(ledgerRoot, { recursive: true, mode: 0o700 })
  if (
    !(await lstat(ledgerRoot)).isDirectory() ||
    (process.platform === 'win32' && !(await restrictWindowsDirectoryAsync(ledgerRoot)))
  ) {
    throw new Error('public_comparison_home_ledger_directory_unavailable')
  }
  const ledger = openHomeComparisonLedger(join(ledgerRoot, `${HOME_COMPARISON_REQUEST_ID}.sqlite`))
  try {
    return await withPairedPhone(
      profile,
      async (phone, authorize) => {
        authorize()
        const requestId = HOME_COMPARISON_REQUEST_ID
        const initial = await homeComparisonForPhone(phone, { requestId, action: 'receipt' })
        if (mode === '--home-receipt' || initial.state === 'answered') {
          return initial
        }
        const submission =
          initial.state === 'unsubmitted'
            ? await homeComparisonForPhone(phone, { requestId, action: 'submit' })
            : initial
        let receipt = submission
        const deadline = performance.now() + 45_000
        while (receipt.state !== 'answered' && performance.now() < deadline) {
          await setTimeout(2500)
          receipt = await homeComparisonForPhone(phone, { requestId, action: 'receipt' })
        }
        return receipt
      },
      (input) => {
        if (mode === '--home-receipt' && input.action !== 'receipt') {
          throw new Error('public_comparison_home_read_only')
        }
        return runHomeComparison(ledger, home, carrier, input.action)
      }
    )
  } finally {
    ledger.close()
  }
}

async function main(mode?: string) {
  if (mode === '--inspect-local-target') {
    console.log(JSON.stringify(await inspectLocalComparisonTarget(), null, 2))
    return
  }
  if (
    mode !== undefined &&
    mode !== '--home-submit-once' &&
    mode !== '--home-receipt' &&
    mode !== '--project-routing-preflight'
  ) {
    throw new Error('public_comparison_preflight_unknown_mode')
  }
  const profile = await mkdtemp(join(tmpdir(), 'orca-public-comparison-'))
  try {
    if (mode === '--project-routing-preflight') {
      console.log(
        JSON.stringify(await withPairedPhone(profile, readProjectRoutingPreflight), null, 2)
      )
      return
    }
    const receipt = mode
      ? await runHomePreflight(profile, mode)
      : await runPublicComparisonPreflight(profile)
    if ('answer' in receipt) {
      const { answer, ...metadata } = receipt
      console.log(
        JSON.stringify(
          { ...metadata, answerSha256: createHash('sha256').update(answer).digest('hex') },
          null,
          2
        )
      )
    } else {
      console.log(JSON.stringify(receipt, null, 2))
    }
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
