import { ChecklistExport } from './ChecklistExport'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { ScrollView, Text, TextInput, View } from 'react-native'
import { useRouter } from 'expo-router'
import { PLANNER } from '../../../src/shared/rpc-contract/speech/assistant-call'
import { Button, s } from './assistant-controls'
import { AssistantPreferences } from './AssistantPreferences'
import { TaskGraphCard } from './TaskGraphCard'
import { PublicComparisonCard } from './PublicComparisonCard'
import { useAssistantConversation } from './use-assistant-conversation'
import { useState } from 'react'
import { botExclusion } from './bot-capability'
export function NativeAssistantHome() {
  const t = useMobileTranslation()
  const [showAssignment, setShowAssignment] = useState(false)
  const labels = {
    queued: t('assistant.queued', '已投递'),
    running: t('assistant.running', '事项处理中'),
    paused: t('assistant.paused', '事项暂停'),
    failed: t('assistant.failed', '需核对'),
    succeeded: t('assistant.succeeded', '收到成果'),
    canceled: t('assistant.canceled', '已取消')
  }
  const router = useRouter()
  const {
    session,
    setSession,
    updating,
    receipts,
    busy,
    running,
    live,
    load,
    deliver,
    checklist,
    change,
    openItem,
    memory,
    setMemory,
    showScope,
    setShowScope,
    status,
    setStatus,
    text,
    setText,
    audio,
    plans,
    pending,
    call,
    prior,
    latest,
    inCall,
    invalidate,
    authorize,
    startGraphCall,
    graph,
    correct
  } = useAssistantConversation()
  const disabled = !!pending || busy || updating
  const assignableBots =
    graph.mode === 'plain-text'
      ? graph.plainTextDirectory
      : graph.directory.filter((bot) => !botExclusion(bot, { permission: 'read-only', budget: 1 }))
  return (
    <ScrollView
      contentContainerStyle={s.page}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <View style={s.row}>
        <Button
          label={t('assistant.back', '‹ 返回')}
          onPress={() => {
            call.current?.stop()
            if (router.canGoBack()) {
              router.back()
            } else {
              router.replace('/')
            }
          }}
        />
        <Text style={s.small}>{t('assistant.header', 'ORCA / 个人助理')}</Text>
      </View>
      <Text style={s.title}>
        {inCall
          ? audio?.reading
            ? t('assistant.readback', '读给你听')
            : audio?.muted
              ? t('assistant.muted', '已静音')
              : audio?.state === '通话中'
                ? t('assistant.listening', '我在听')
                : t('assistant.connecting', '正在连接…')
          : t('assistant.greeting', '今天想推进什么？')}
      </Text>
      <View style={s.card}>
        <Text style={s.meta}>
          {audio?.state ?? t('assistant.voiceOrText', '文字或语音')} ·{' '}
          {audio?.model || t('assistant.local', '配对电脑本地听写')}
        </Text>
        {audio && (
          <Text style={s.body}>
            {audio.muted && inCall ? t('assistant.mutePrefix', '已静音 · ') : ''}
            {audio.note} {audio.turn > 0 ? `第 ${audio.turn} 句` : ''}
          </Text>
        )}
        {audio?.transcript && (
          <Text selectable style={s.body}>
            {audio.transcript}
          </Text>
        )}
        {inCall ? (
          <View style={s.row}>
            <Button
              label={audio?.muted ? t('assistant.unmute', '取消静音') : t('assistant.mute', '静音')}
              onPress={() => call.current?.mute()}
            />
            {audio?.reading && (
              <Button
                primary
                label={t('assistant.interrupt', '打断，继续说')}
                onPress={() => call.current?.interrupt()}
              />
            )}
            <Button label={t('assistant.end', '挂断')} onPress={() => call.current?.stop()} />
          </View>
        ) : (
          <>
            <TextInput
              style={s.input}
              placeholder={t('assistant.example', '我只有十分钟，建议先做哪件事？')}
              placeholderTextColor="#6d766e"
              maxLength={500}
              value={text}
              onChangeText={setText}
              multiline
            />
            <View style={s.row}>
              <Button
                primary
                label={t('assistant.graphAutoPreview', '预览自动分工')}
                disabled={!text.trim() || disabled || graph.busy}
                onPress={() => void graph.compose(text)}
              />
              <Button
                label={t('assistant.graphPlainTextPreview', '普通文本问答')}
                disabled={!text.trim() || disabled || graph.busy}
                onPress={() => void graph.composePlainText(text)}
              />
              <Button
                label={t('assistant.call', '开始通话')}
                disabled={disabled || graph.busy}
                onPress={startGraphCall}
              />
              {!!assignableBots.length && (
                <Button
                  label={t('assistant.graphChooseBot', '指定本次 Bot')}
                  disabled={graph.busy}
                  onPress={() => setShowAssignment(!showAssignment)}
                />
              )}
              {!session?.scope.length ? (
                <Button
                  label={t('assistant.connect', '连接近期工作')}
                  disabled={disabled}
                  onPress={load}
                />
              ) : (
                <Button
                  label={t('assistant.suggest', '给我建议')}
                  disabled={!text.trim() || disabled}
                  onPress={() => authorize(false)}
                />
              )}
            </View>
            {showAssignment && (
              <View style={s.row}>
                <Button
                  label={t('assistant.graphSelectAutomatically', '自动选择')}
                  primary={!graph.selected}
                  disabled={graph.busy}
                  onPress={() => graph.select()}
                />
                {assignableBots.map((bot) => (
                  <Button
                    key={bot.botId}
                    label={bot.botName}
                    primary={graph.selected === bot.botId}
                    disabled={graph.busy}
                    onPress={() => graph.select(bot.botId)}
                  />
                ))}
              </View>
            )}
          </>
        )}
        <Text style={s.small}>
          {PLANNER} {t('assistant.quota', '· 订阅额度，费用未知 · 确认前只读')}
        </Text>
        {!!pending && <Text style={s.body}>{pending}</Text>}
        {!inCall && !!pending && (
          <Button
            label={t('assistant.abandon', '放弃本次回复')}
            onPress={() => {
              invalidate()
              setStatus(t('assistant.abandoned', '不再接收此次回复，已发请求可能耗用额度'))
            }}
          />
        )}
        {!!status && (
          <Text accessibilityLiveRegion="polite" style={s.meta}>
            {status}
          </Text>
        )}
      </View>
      {session && (
        <View style={s.row}>
          <Button
            label={t('assistant.scope', '近期工作 · ') + session.scope.length}
            onPress={() => setShowScope(!showScope)}
          />
          {!inCall && (
            <Button
              label={t('assistant.refresh', '重新读取')}
              disabled={running || disabled}
              onPress={load}
            />
          )}
        </View>
      )}
      {session &&
        showScope &&
        session.scope.map(({ item, bot }) => (
          <Button
            key={item.uid}
            disabled={inCall || disabled || running}
            label={`${bot} · ${item.title.slice(0, 160)}  ×`}
            onPress={() => {
              invalidate()
              prior.current = undefined
              setSession({
                ...session,
                scope: session.scope.filter((t) => t.item.uid !== item.uid)
              })
            }}
          />
        ))}
      {plans.map((p) => {
        const r = receipts.find((entry) => entry.requestId === p.requestId)
        return (
          <View key={p.requestId} style={s.card}>
            <Text style={s.meta}>
              第 {p.revision} {t('assistant.version', '版 ·')} {p.utterance}
            </Text>
            <Text selectable style={s.heading}>
              {p.decision.goal}
            </Text>
            <Text selectable style={s.body}>
              {p.decision.rationale}
            </Text>
            {p.target && (
              <>
                <Text style={s.small}>
                  {t('assistant.basis', '依据 ·')} {p.target.item.title} ·{' '}
                  {new Date(p.target.item.lastActivityAt).toLocaleDateString()}
                </Text>
                <Text style={s.small}>
                  {t('assistant.candidate', '候选 ·')} {p.target.bot} /{' '}
                  {p.target.model ?? t('assistant.unresolved', '未明确')}{' '}
                  {t('assistant.notice', '· 仅选委托时写入事项并通知 Bot，调用及费用未知')}
                </Text>
              </>
            )}
            <Text selectable style={s.small}>
              {p.model} {t('assistant.calls', '· 规划 1 次 ·')} {p.requestId} / {p.hostEventId}
            </Text>
            {p.routeReason && (
              <Text selectable style={s.small}>
                {t('assistant.routeBasis', '路由依据')} · {p.routeReason}
              </Text>
            )}
            {!!p.routeBasis?.length && (
              <Text selectable style={s.small}>
                {t('assistant.learningBasis', '学习依据 ·')} {p.routeBasis.join('；')}
              </Text>
            )}
            {p === latest.current &&
              !p.blocked &&
              !running &&
              !r &&
              p.decision.action === 'checklist' && (
                <Button
                  primary
                  disabled={disabled}
                  label={t('assistant.compileLocal', '本机生成验收清单 · 不派工')}
                  onPress={() => checklist(p)}
                />
              )}
            {p.blocked && <Text style={s.meta}>{p.blocked}</Text>}
            {p === latest.current &&
              !p.blocked &&
              !running &&
              (!r || (r.state === 'failed' && !r.eventId && !r.unknown)) && (
                <Button
                  primary={p.decision.action !== 'checklist'}
                  label={
                    r ? t('assistant.retry', '核对并重试') : t('assistant.approve', '确认委托')
                  }
                  disabled={disabled}
                  onPress={() => deliver(p)}
                />
              )}
            {p === latest.current &&
              !p.blocked &&
              live &&
              live.eventId &&
              !live.replaces &&
              live.itemUid === p.target?.item.uid &&
              live.revision < p.revision && (
                <Button
                  primary
                  label={t('assistant.correct', '确认改口，通知原事项')}
                  disabled={disabled}
                  onPress={() => deliver(p, live)}
                />
              )}
            {r && (
              <>
                <Text selectable style={s.meta}>
                  {labels[r.state]} ·{' '}
                  {r.artifact
                    ? t('assistant.localReceipt', '本机工具 · 文件已校验')
                    : (r.eventId ?? t('assistant.waiting', '等待事件号'))}{' '}
                  {r.reason}
                </Text>
                {r.artifact && <ChecklistExport file={r.artifact} notice={setStatus} />}
                {r.dispatch && (
                  <Text selectable style={s.small}>
                    {t('assistant.itemDispatch', '事项关联派工，归属本次待核对')} · {r.dispatch}
                  </Text>
                )}
                {r.result && (
                  <Text selectable style={s.body}>
                    {r.result}
                  </Text>
                )}
                {r.files?.map((f) => (
                  <Text key={f} selectable style={s.small}>
                    {t('assistant.file', '事项文件 ·')} {f}
                  </Text>
                ))}
                {r.replacedBy && (
                  <Text style={s.small}>
                    {t('assistant.replaced', '已发送新版，以上为改口前的状态')}
                  </Text>
                )}
                {!r.replacedBy && ['queued', 'running'].includes(r.state) && (
                  <View style={s.row}>
                    <Button
                      label={t('assistant.pause', '暂停事项')}
                      disabled={busy}
                      onPress={() => change(r, 'waiting')}
                    />
                    <Button
                      label={t('assistant.cancel', '取消事项')}
                      disabled={busy}
                      onPress={() => change(r, 'canceled')}
                    />
                  </View>
                )}
                <Button
                  label={t('assistant.open', '打开原事项与成果')}
                  onPress={() => openItem(p)}
                />
              </>
            )}
          </View>
        )
      })}
      <TaskGraphCard
        plan={graph.plan}
        snapshot={graph.snapshot}
        busy={graph.busy}
        active={graph.active}
        disabled={disabled || inCall}
        onDispatch={graph.dispatch}
        onPause={() => graph.halt('pause')}
        onCancel={() => graph.halt('cancel')}
        onRevise={() =>
          void (graph.mode === 'plain-text'
            ? graph.composePlainText(text, true)
            : graph.compose(text, true))
        }
        onCorrect={correct}
      />
      <AssistantPreferences memory={memory} setMemory={setMemory} setStatus={setStatus} />
      {!inCall && <PublicComparisonCard />}
    </ScrollView>
  )
}
