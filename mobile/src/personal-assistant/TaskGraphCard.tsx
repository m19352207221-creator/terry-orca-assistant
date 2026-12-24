import { Text, View } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { Button, s } from './assistant-controls'
import type { GraphPlan } from './assistant-graph-plan'
import type { GraphSnapshot, SubtaskRecord, SubtaskState } from './multi-bot-scheduler'

export type CorrectionKind = 'prefer' | 'avoid' | 'once'

type Row = {
  key: string
  goal: string
  botName: string
  model: string
  requestId: string
  budget: number
  evidenceTitle: string
  routeReason?: string
  sideEffect: boolean
  dependsOn: readonly string[]
  state: SubtaskState | 'preview'
  reason?: string
  result?: string
}

const settled = new Set<SubtaskState>(['succeeded', 'failed', 'canceled'])
const inFlightStates = new Set<SubtaskState>(['pending', 'dispatched', 'running'])

export function TaskGraphCard({
  plan,
  snapshot,
  busy,
  active,
  disabled,
  onDispatch,
  onPause,
  onCancel,
  onRevise,
  onCorrect
}: {
  plan: GraphPlan | null
  snapshot: GraphSnapshot | null
  busy: boolean
  active: boolean
  disabled: boolean
  onDispatch: () => void
  onPause: () => void
  onCancel: () => void
  onRevise: () => void
  onCorrect: (subtask: SubtaskRecord, kind: CorrectionKind) => void
}) {
  const t = useMobileTranslation()
  if (!plan && !snapshot) {
    return null
  }
  const stateLabel = (state: SubtaskState | 'preview') => {
    switch (state) {
      case 'pending':
        return t('assistant.subtaskPending', '待派工')
      case 'dispatched':
        return t('assistant.subtaskDispatched', '已派工（在途）')
      case 'running':
        return t('assistant.subtaskRunning', '执行中（在途）')
      case 'succeeded':
        return t('assistant.subtaskSucceeded', '已交付')
      case 'failed':
        return t('assistant.subtaskFailed', '失败')
      case 'canceled':
        return t('assistant.subtaskCanceled', '已取消')
      case 'paused':
        return t('assistant.subtaskPaused', '已暂停')
      case 'rejected':
        return t('assistant.subtaskRejected', '未派工')
      case 'timed-out':
        return t('assistant.subtaskTimedOut', '超时已隔离')
      case 'stale':
        return t('assistant.subtaskStale', '旧版已隔离')
      default:
        return t('assistant.subtaskPreview', '预览')
    }
  }
  const summaryLabel = () => {
    switch (snapshot?.summary.state) {
      case 'running':
        return t('assistant.graphRunning', '进行中')
      case 'succeeded':
        return t('assistant.graphSucceeded', '全部完成')
      case 'failed':
        return t('assistant.graphFailedState', '未交付')
      case 'canceled':
        return t('assistant.graphCanceledState', '已终止')
      case 'partial':
        return t('assistant.graphPartial', '部分完成')
      default:
        return t('assistant.graphIdle', '未开始')
    }
  }
  const rows: Row[] =
    plan?.kind !== 'ready' && snapshot
      ? snapshot.subtasks.map((subtask) => ({
          key: subtask.subtaskId,
          goal: subtask.goal,
          botName: subtask.botName,
          model: subtask.model,
          requestId: subtask.requestId,
          budget: subtask.budget,
          evidenceTitle: subtask.evidenceTitle,
          routeReason: subtask.routeReason,
          sideEffect: subtask.sideEffect,
          dependsOn: subtask.dependsOn,
          state: subtask.state,
          reason: subtask.reason,
          result: subtask.result
        }))
      : plan?.kind === 'ready'
        ? plan.graph.subtasks.map((subtask) => ({
            key: subtask.id,
            goal: subtask.goal,
            botName: subtask.botName,
            model: subtask.model,
            requestId: '',
            budget: subtask.budget,
            evidenceTitle: subtask.evidenceTitle,
            routeReason: subtask.routeReason,
            sideEffect: subtask.sideEffect,
            dependsOn: subtask.dependsOn,
            state: 'preview' as const
          }))
        : []
  const records = new Map((snapshot?.subtasks ?? []).map((subtask) => [subtask.subtaskId, subtask]))
  const answeredSubtasks = (snapshot?.subtasks ?? []).filter(
    ({ state, result }) => state === 'succeeded' && !!result
  )
  const inFlightSubtasks = (snapshot?.subtasks ?? []).filter(({ state }) =>
    inFlightStates.has(state)
  )
  return (
    <View style={s.card}>
      <Text style={s.heading}>{t('assistant.graphTitle', '多 Bot 任务图')}</Text>
      {snapshot && (
        <>
          <Text style={s.meta}>
            {t('assistant.graphAdapter', '派工通道 ·')}{' '}
            {snapshot.adapterKind === 'orca-owner-rpc'
              ? t('assistant.graphAdapterOwner', '电脑事项 RPC')
              : snapshot.adapterKind === 'orca-plain-text-home-rpc'
                ? t(
                    'assistant.graphAdapterPlainText',
                    '普通文本常规 Home 问答（无项目 · 按宿主现有权限，无隔离保证）'
                  )
                : t('assistant.graphAdapterSynthetic', '测试用合成适配器')}
          </Text>
          <Text style={s.small}>
            {t('assistant.graphState', '状态 ·')} {summaryLabel()} ·{' '}
            {t('assistant.graphCounts', '成功 / 失败 / 取消 / 待处理')} {snapshot.summary.succeeded}{' '}
            / {snapshot.summary.failed} / {snapshot.summary.canceled} / {snapshot.summary.pending}
          </Text>
          <Text style={s.small}>
            {t('assistant.graphBudget', '派工额度 ·')} {snapshot.budgetSpent} / {snapshot.budgetCap}
          </Text>
          {!!snapshot.summary.reason && <Text style={s.small}>{snapshot.summary.reason}</Text>}
        </>
      )}
      {plan?.kind === 'ready' && !snapshot && (
        <>
          <Text style={s.small}>
            {t('assistant.graphGoal', '目标 ·')} {plan.graph.parentGoal}
          </Text>
          <Text style={s.small}>
            {t('assistant.graphBudget', '派工额度 ·')} {plan.graph.budgetCap}
          </Text>
          {!!plan.riskDisclosure && <Text style={s.small}>{plan.riskDisclosure}</Text>}
        </>
      )}
      {plan?.kind === 'refused' && (
        <Text style={s.meta}>
          {t('assistant.graphRefused', '未生成任务图 ·')} {plan.reason}
        </Text>
      )}
      {rows.map((row) => {
        const record = records.get(row.key)
        return (
          <View key={row.key} style={{ gap: 4 }}>
            <Text selectable style={s.body}>
              {stateLabel(row.state)} · {row.goal}
            </Text>
            <Text selectable style={s.small}>
              {t('assistant.subtaskBot', 'Bot ·')} {row.botName} / {row.model}
            </Text>
            {!!row.routeReason && <Text style={s.small}>{row.routeReason}</Text>}
            <Text selectable style={s.small}>
              {t('assistant.subtaskPermission', '权限 ·')}{' '}
              {t('assistant.subtaskPermissionValue', '只读')} ·{' '}
              {t('assistant.subtaskBudget', '额度 ·')} {row.budget}
              {row.dependsOn.length ? ` · ${row.dependsOn.join('、')}` : ''}
            </Text>
            <Text selectable style={s.small}>
              {t('assistant.subtaskEvidence', '依据 ·')} {row.evidenceTitle}
            </Text>
            {!!row.requestId && (
              <Text selectable style={s.small}>
                {t('assistant.subtaskRequest', '请求 ·')} {row.requestId}
              </Text>
            )}
            {row.sideEffect && (
              <Text style={s.small}>
                {t('assistant.subtaskSideEffect', '含对外动作，需单独确认')}
              </Text>
            )}
            {!!row.reason && <Text style={s.small}>{row.reason}</Text>}
            {!!row.result && active && (
              <Text selectable style={s.body}>
                {t('assistant.subtaskResult', '成果 ·')} {row.result}
              </Text>
            )}
            {row.state !== 'preview' && record && settled.has(record.state) && (
              <View style={s.row}>
                <Button
                  label={t('assistant.correctPrefer', '以后这类优先用它')}
                  disabled={busy}
                  onPress={() => onCorrect(record, 'prefer')}
                />
                <Button
                  label={t('assistant.correctAvoid', '以后这类避开它')}
                  disabled={busy}
                  onPress={() => onCorrect(record, 'avoid')}
                />
                <Button
                  label={t('assistant.correctOnce', '仅本次，不改长期')}
                  disabled={busy}
                  onPress={() => onCorrect(record, 'once')}
                />
              </View>
            )}
          </View>
        )
      })}
      {snapshot && answeredSubtasks.length > 0 && (
        <View style={s.card}>
          <Text style={s.heading}>{t('assistant.graphDeliverySummary', '成果汇总')}</Text>
          {inFlightSubtasks.length > 0 && (
            <Text selectable style={s.small}>
              {answeredSubtasks.length}/{snapshot.subtasks.length}{' '}
              {t('assistant.graphSummaryAnswered', '实答')} + {inFlightSubtasks.length}/
              {snapshot.subtasks.length} {t('assistant.graphSummaryInFlight', '在途')}
            </Text>
          )}
          {answeredSubtasks.map(({ subtaskId, goal, result }) => (
            <Text key={subtaskId} selectable style={s.body}>
              {goal}
              {'\n'}
              {result}
            </Text>
          ))}
          {inFlightSubtasks.map(({ subtaskId, botName, goal }) => (
            <Text key={subtaskId} selectable style={s.body}>
              {botName} · {goal}
              {'\n'}
              {t('assistant.graphSubtaskInFlight', '在途（未收到原回复，不重发、不编造）')}
            </Text>
          ))}
        </View>
      )}
      {!!snapshot?.isolated.length && (
        <>
          <Text style={s.meta}>{t('assistant.subtaskIsolated', '已隔离的旧版子任务 ·')}</Text>
          {snapshot.isolated.map((subtask) => (
            <Text key={`${subtask.subtaskId}-${subtask.requestId}`} selectable style={s.small}>
              {stateLabel(subtask.state)} · {subtask.botName} · {subtask.goal} · {subtask.requestId}
            </Text>
          ))}
        </>
      )}
      {!!plan?.excluded.length && (
        <>
          <Text style={s.meta}>{t('assistant.graphExcluded', '未纳入的 Bot ·')}</Text>
          {plan.excluded.map((entry) => (
            <Text key={entry.botId} selectable style={s.small}>
              {entry.botName} · {entry.reason}
            </Text>
          ))}
        </>
      )}
      <View style={s.row}>
        {plan?.kind === 'ready' &&
          !plan.adviceOnly &&
          (!active || plan.graph.revision > (snapshot?.revision ?? 0)) && (
            <Button
              primary
              label={t('assistant.graphDispatch', '确认派工')}
              disabled={disabled || busy}
              onPress={onDispatch}
            />
          )}
        {active && (
          <>
            <Button
              label={t('assistant.graphPause', '暂停任务图')}
              disabled={busy}
              onPress={onPause}
            />
            <Button
              label={t('assistant.graphCancel', '取消任务图')}
              disabled={busy}
              onPress={onCancel}
            />
          </>
        )}
        {!!snapshot && (
          <Button
            label={t('assistant.graphRevise', '按新说法改口')}
            disabled={disabled || busy}
            onPress={onRevise}
          />
        )}
      </View>
    </View>
  )
}
