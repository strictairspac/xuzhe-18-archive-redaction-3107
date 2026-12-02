import { meta } from './workspace'
import { emptyIntake } from './domain/intake'
import type { IntakeState, State } from './types'

const key = meta.slug + ':workspace:v1'

function isIntake(value: unknown): value is IntakeState {
  if (!value || typeof value !== 'object') return false
  const data = value as Record<string, unknown>
  return Array.isArray(data.keys) && Array.isArray(data.queue) && Array.isArray(data.reports)
}

export function readState(): State | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.runs) || !Array.isArray(data.handoffs)) return
    if (!['operator', 'reviewer', 'reader'].includes(data.role)) return
    // 旧版本状态没有收录子状态，补一个空结构
    data.intake = isIntake(data.intake) ? data.intake : emptyIntake()
    return data
  } catch {
    return undefined
  }
}

export function writeState(state: State) {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}
