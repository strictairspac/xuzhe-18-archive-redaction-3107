import { useRef, useState } from 'react'
import { useWorkspace, workspace } from '../store'
import { Button, StatusPill } from '../library'
import {
  outcomeMeta,
  pendingCount,
  pendingReviews,
  parseIntakeFile,
  reviewReasonText,
} from '../core/domain/intake'
import { rowTime } from '../core/workspace'
import type { IntakeReportRow } from '../core/types'

const samples = [
  { label: '载入演示来件·第一批', path: '/samples/intake-batch-1.json' },
  { label: '载入演示来件·第二批', path: '/samples/intake-batch-2.json' },
]

export default function IntakePanel() {
  const { intake, role } = useWorkspace()
  const fileInput = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [rows, setRows] = useState<IntakeReportRow[]>([])
  const locked = role === 'reader'
  const queued = pendingCount(intake)

  function drainQueue(): string {
    let message = ''
    const collected: IntakeReportRow[] = []
    for (;;) {
      const result = workspace.processNext()
      if (result.error) { message = result.error; break }
      if (!result.batch) break
      collected.push(...result.rows)
    }
    if (collected.length) setRows(collected)
    return message
  }

  function acceptText(fileName: string, text: string) {
    setError('')
    try {
      const entries = parseIntakeFile(text)
      const enqueued = workspace.ingest(fileName, entries)
      if (enqueued.error) { setError(enqueued.error); return }
      const failure = drainQueue()
      if (failure) setError(failure)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '来件文件解析失败。')
    }
  }

  async function loadSample(path: string) {
    setError('')
    try {
      const response = await fetch(path)
      if (!response.ok) throw new Error('演示来件读取失败（' + response.status + '）。')
      acceptText(path.split('/').pop() ?? path, await response.text())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '演示来件读取失败。')
    }
  }

  const reviews = pendingReviews(intake)

  return <section className="panel intake-panel">
    <div className="actions intake-heading">
      <h2>外采来件收录</h2>
      <StatusPill tone={queued ? 'warn' : 'neutral'}>{queued ? queued + ' 条待处理' : '队列已清空'}</StatusPill>
    </div>
    <p className="intake-rule">同组同编号才算同一卷段。仅一边修订时沿用修订的一边；两边都改过且内容不同时保留馆内稿并标记待核对。卷段撤回后，再送来的稿不重新入册。</p>
    <div className="actions action-row">
      <Button primary disabled={locked} onClick={() => fileInput.current?.click()}>选择来件文件</Button>
      {samples.map(sample => <Button key={sample.path} disabled={locked} onClick={() => loadSample(sample.path)}>{sample.label}</Button>)}
      {queued > 0 && <Button disabled={locked} onClick={() => setError(drainQueue())}>继续收录待处理项</Button>}
      <input ref={fileInput} type="file" accept=".json,.jsonl,application/json" hidden onChange={async event => {
        const file = event.target.files?.[0]
        if (file) acceptText(file.name, await file.text())
        event.target.value = ''
      }} />
    </div>
    {locked && <p className="muted">访客身份仅可查看，收录与核对请切换到录入员或复核员。</p>}
    {error && <p role="alert" className="feedback">{error}</p>}

    {intake.queue.length > 0 && <div className="intake-queue">
      <h3>待处理队列（中断后可恢复）</h3>
      {intake.queue.map(batch => <div key={batch.id} className="queue-card">
        <div className="actions">
          <strong>{batch.fileName}</strong>
          <small>{batch.entries.length} 条 · 到件 {rowTime(batch.receivedAt)}</small>
          <Button className="small-button" disabled={locked} onClick={() => workspace.discardPending(batch.id)}>移出队列</Button>
        </div>
        <ul>{batch.entries.map((entry, index) => <li key={index}>{entry.group} · {entry.code}{entry.withdrawn ? '（撤回通知）' : ''}</li>)}</ul>
      </div>)}
    </div>}

    {reviews.length > 0 && <div className="intake-reviews">
      <h3>待核对清单（{reviews.length}）</h3>
      {reviews.map(tracked => <div key={tracked.key} className="review-card">
        <div className="actions"><strong>{tracked.group} · {tracked.code}</strong>
          <StatusPill tone="warn">待核对</StatusPill></div>
        <p>{tracked.review && reviewReasonText[tracked.review.reason]}</p>
        <div className="actions">
          <Button primary className="small-button" disabled={locked} onClick={() => setError(workspace.resolveReview(tracked.key, 'adopt'))}>采用来件</Button>
          <Button className="small-button" disabled={locked} onClick={() => setError(workspace.resolveReview(tracked.key, 'keep'))}>维持馆内稿</Button>
        </div>
      </div>)}
    </div>}

    {rows.length > 0 && <div className="intake-result">
      <h3>本次收录结果</h3>
      <ul className="report-list">
        {rows.map((row, index) => <li key={index}>
          <StatusPill tone={outcomeMeta[row.outcome].tone}>{outcomeMeta[row.outcome].label}</StatusPill>
          <span className="report-target">{row.group} · {row.code}</span>
          <small>{row.detail}</small>
        </li>)}
      </ul>
    </div>}

    {intake.reports.length > 0 && <details className="intake-history">
      <summary>历史收录记录（最近 {intake.reports.length} 条）</summary>
      <ul className="report-list">
        {intake.reports.map((row, index) => <li key={index}>
          <StatusPill tone={outcomeMeta[row.outcome].tone}>{outcomeMeta[row.outcome].label}</StatusPill>
          <span className="report-target">{row.group} · {row.code}</span>
          <small>{rowTime(row.at)} · {row.fileName} · {row.detail}</small>
        </li>)}
      </ul>
    </details>}
  </section>
}
