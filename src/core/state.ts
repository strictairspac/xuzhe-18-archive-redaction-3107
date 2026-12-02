import { publicationCheck } from '../domain/publication'
import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { readState, writeState } from './storage'
import { createSnapshot } from './snapshots'
import { validateFields } from './validation'
import {
  discardBatch,
  emptyIntake,
  enqueueIntake,
  processHeadBatch,
  resolveReview as resolveReviewState,
  syncIntakeOnSave,
} from './domain/intake'
import type { IntakeEntry, IntakeReportRow, Item, Parameters, Role, State } from './types'

export function createWorkspace() {
  let current: State = readState() ?? { items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator', intake: emptyIntake() }
  const observers = new Set<() => void>()

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      if (!item.id) {
        const created = { ...item, id: crypto.randomUUID() }
        return commit({ ...current, items: [...current.items, created], intake: syncIntakeOnSave(current.intake, created, undefined) })
      }
      const previous = current.items.find(existing => existing.id === item.id)
      return commit({
        ...current,
        items: current.items.map(existing => existing.id === item.id ? item : existing),
        intake: syncIntakeOnSave(current.intake, item, previous),
      })
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit({ ...current, items: current.items.filter(item => item.id !== id) })
    },
    // 来件先进待处理队列，落盘后再逐条收录；刷新或中断后可从队列恢复
    ingest(fileName: string, entries: IntakeEntry[]) {
      if (current.role === 'reader') return { error: '访客仅可查看已有结论，不能收录来件。' }
      const error = commit({ ...current, intake: enqueueIntake(current.intake, fileName, entries) })
      return { error }
    },
    processNext(): { error: string; batch?: { fileName: string }; rows: IntakeReportRow[] } {
      if (current.role === 'reader') return { error: '访客仅可查看已有结论，不能收录来件。', rows: [] }
      const result = processHeadBatch(current)
      if (!result) return { error: '', rows: [] }
      const error = commit(result.state)
      return { error, batch: { fileName: result.batch.fileName }, rows: result.rows }
    },
    discardPending(batchId: string) {
      return commit({ ...current, intake: discardBatch(current.intake, batchId) })
    },
    resolveReview(key: string, action: 'adopt' | 'keep') {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const result = resolveReviewState(current, key, action)
      if (result.error) return result.error
      return commit(result.state)
    },
    run(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const items = current.items.filter(item => selected.includes(item.id))
      if (!items.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      try {
        const run = createSnapshot(items, parameters, scenario)
        return commit({ ...current, runs: [run, ...current.runs] })
      } catch {
        return '演算未完成，请检查当前输入和参数。'
      }
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      const run = current.runs.find(run => run.id === runId)
      if (!run) return '这份演算记录已经不存在。'
      const blocked = publicationCheck(run)
      if (blocked) return blocked
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
  }
}

export const workspace = createWorkspace()
