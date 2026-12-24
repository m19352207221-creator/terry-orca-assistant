import {
  AssistantRequest,
  ChecklistConfirm
} from '../../../../../shared/rpc-contract/speech/assistant-call'
import { defineMethod, type RpcContext } from '../../core'
import {
  HomeComparisonRequest,
  PublicComparisonRequest,
  PublicComparisonRpcRequest,
  type HomeComparisonInput,
  type HomeComparisonReply
} from '../../../../../shared/rpc-contract/speech/public-comparison'
import {
  PlainTextQaReceiptRequest,
  PlainTextQaRpcRequest,
  PlainTextQaSubmitRequest
} from '../../../../../shared/rpc-contract/speech/plain-text-qa'
import type { PlainTextQaBridge } from '../../../../bots/assistant-plain-text-qa'
import { itemsViewerOf } from '../bots-items-owner-person'
import {
  DictationChunk,
  DictationHandle,
  DictationSetup,
  DictationStart,
  OpenAiSpeechKeySet,
  SpeechModelAction,
  SpeechModelDelete,
  SpeechSetupRead
} from '../../../../../shared/rpc-contract/speech/speech-params'

export function requireAssistantPhone({
  clientId,
  clientKind,
  pairedDeviceId,
  caller
}: Pick<RpcContext, 'clientId' | 'clientKind' | 'pairedDeviceId' | 'caller'>) {
  if (
    !clientId ||
    !pairedDeviceId ||
    caller?.kind !== 'paired-device' ||
    caller.agent ||
    caller.deviceId !== pairedDeviceId ||
    clientKind !== 'mobile'
  ) {
    throw new Error('assistant_mobile_required')
  }
  return pairedDeviceId
}

export function publicComparisonMethod(
  homeComparison?: (params: HomeComparisonInput, deviceId: string) => Promise<HomeComparisonReply>
) {
  return defineMethod({
    name: 'speech.assistant.publicComparison',
    permission: 'workspace',
    share: 'not-shared',
    params: PublicComparisonRpcRequest,
    handler: async (params, context) => {
      const deviceId = requireAssistantPhone(context)
      if (
        context.callerScope?.kind !== 'mobile' ||
        context.callerScope.delegated ||
        itemsViewerOf(context) !== ''
      ) {
        throw new Error('public_comparison_owner_phone_required')
      }
      if (params.action === 'submit' || params.action === 'receipt') {
        if (!homeComparison) {
          throw new Error('public_comparison_home_disabled')
        }
        return homeComparison(HomeComparisonRequest.parse(params), deviceId)
      }
      const { publicComparison } = await import('../../../../bots/assistant-public-comparison')
      return publicComparison(context.runtime, deviceId, PublicComparisonRequest.parse(params))
    }
  })
}

export function plainTextQaMethod(bridge?: PlainTextQaBridge) {
  return defineMethod({
    name: 'speech.assistant.plainTextQa',
    permission: 'workspace',
    share: 'not-shared',
    params: PlainTextQaRpcRequest,
    handler: async (params, context) => {
      const deviceId = requireAssistantPhone(context)
      if (
        context.callerScope?.kind !== 'mobile' ||
        context.callerScope.delegated ||
        itemsViewerOf(context) !== ''
      ) {
        throw new Error('plain_text_qa_owner_phone_required')
      }
      if (params.action === 'catalog') {
        if (bridge) {
          return bridge.catalog(deviceId)
        }
        const { readRuntimePlainTextCatalog } =
          await import('../../../../bots/assistant-plain-text-qa')
        return readRuntimePlainTextCatalog(context.runtime)
      }
      if (!bridge) {
        throw new Error('plain_text_qa_home_carrier_unavailable')
      }
      if (params.action === 'submit') {
        return bridge.submit(PlainTextQaSubmitRequest.parse(params), deviceId)
      }
      return bridge.receipt(PlainTextQaReceiptRequest.parse(params), deviceId)
    }
  })
}

export const SPEECH_METHODS = [
  publicComparisonMethod(),
  plainTextQaMethod(),
  defineMethod({
    name: 'speech.assistant.plan',
    permission: 'workspace',
    share: 'not-shared',
    params: AssistantRequest,
    handler: async (params, context) => {
      const pairedDeviceId = requireAssistantPhone(context)
      const { planForPhone } = await import('../../../../speech/assistant-planner')
      const { prepareChecklist } = await import('../../../../speech/assistant-checklist')
      return prepareChecklist(pairedDeviceId, params, () => planForPhone(pairedDeviceId, params))
    }
  }),
  defineMethod({
    name: 'speech.assistant.checklist',
    permission: 'workspace',
    share: 'not-shared',
    params: ChecklistConfirm,
    handler: async (params, context) => {
      const device = requireAssistantPhone(context)
      const { makeChecklist } = await import('../../../../speech/assistant-checklist')
      return makeChecklist(device, params, context)
    }
  }),
  defineMethod({
    name: 'speech.models.list',
    permission: 'workspace',
    share: 'not-shared',
    params: SpeechSetupRead,
    handler: async (params, { runtime }) => runtime.listMobileSpeechModels(params ?? {})
  }),
  defineMethod({
    name: 'speech.models.download',
    permission: 'workspace',
    share: 'not-shared',
    params: SpeechModelAction,
    handler: async (params, { runtime }) => runtime.downloadMobileSpeechModel(params.modelId)
  }),
  defineMethod({
    name: 'speech.models.delete',
    permission: 'workspace',
    share: 'not-shared',
    params: SpeechModelDelete,
    handler: async (params, { runtime }) =>
      runtime.deleteMobileSpeechModel(params.modelId, params.locale)
  }),
  defineMethod({
    name: 'speech.dictation.setup',
    permission: 'workspace',
    share: 'not-shared',
    params: DictationSetup,
    handler: async (params, { runtime }) =>
      runtime.configureMobileDictation({
        ...(params.enabled !== undefined ? { enabled: params.enabled } : {}),
        ...(params.modelId !== undefined ? { modelId: params.modelId } : {}),
        ...(params.dictationMode !== undefined ? { dictationMode: params.dictationMode } : {}),
        ...(params.dictationHoldToRecord !== undefined
          ? { dictationHoldToRecord: params.dictationHoldToRecord }
          : {}),
        locale: params.locale
      })
  }),
  defineMethod({
    name: 'speech.dictation.start',
    permission: 'workspace',
    share: 'not-shared',
    params: DictationStart,
    handler: async (params, { runtime, clientId }) =>
      runtime.startMobileDictation({ ...params, clientId })
  }),
  defineMethod({
    name: 'speech.dictation.chunk',
    permission: 'workspace',
    share: 'not-shared',
    params: DictationChunk,
    handler: (params, { runtime, clientId }) => runtime.feedMobileDictation({ ...params, clientId })
  }),
  defineMethod({
    name: 'speech.dictation.finish',
    permission: 'workspace',
    share: 'not-shared',
    params: DictationHandle,
    handler: async (params, { runtime, clientId }) =>
      runtime.finishMobileDictation({ ...params, clientId })
  }),
  defineMethod({
    name: 'speech.dictation.cancel',
    permission: 'workspace',
    share: 'not-shared',
    params: DictationHandle,
    handler: async (params, { runtime, clientId }) =>
      runtime.cancelMobileDictation({ ...params, clientId })
  }),
  defineMethod({
    name: 'speech.openAiKey.status',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime }) => runtime.getOpenAiSpeechKeyStatus()
  }),
  defineMethod({
    name: 'speech.openAiKey.set',
    permission: 'settings-write',
    share: 'not-shared',
    params: OpenAiSpeechKeySet,
    handler: async (params, { runtime }) => runtime.setOpenAiSpeechKey(params.apiKey)
  }),
  defineMethod({
    name: 'speech.openAiKey.clear',
    permission: 'settings-write',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime }) => runtime.clearOpenAiSpeechKey()
  })
]
