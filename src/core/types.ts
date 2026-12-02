export type InputValue = string | number
export type Field = { key: string; label: string; type: 'number' | 'text' | 'select'; unit?: string; min?: number; max?: number; step?: number; options?: string[] }
export type Item = { id: string; name: string; group: string; values: Record<string, InputValue>; note: string }
export type Scenario = { name: string; description: string; values: Record<string, InputValue> }
export type Tone = 'good' | 'warn' | 'neutral'
export type Finding = { id: string; title: string; detail: string; value: string; tone: Tone }
export type Metric = { label: string; value: string; detail: string }
export type Mark = { label: string; value: number; limit?: number; group?: string }
export type Plot = { title: string; unit: string; marks: Mark[]; variant: 'bars' | 'line' | 'range' | 'matrix' | 'stack' }
export type Result = { headline: string; summary: string; metrics: Metric[]; findings: Finding[]; plot: Plot }
export type Parameters = Record<string, InputValue>

export type Role = 'operator' | 'reviewer' | 'reader'
export type Snapshot = { id: string; at: string; scenario: string; parameters: Parameters; inputs: string[]; result: Result }
export type Handoff = { runId: string; at: string; note: string }

// 外采来件收录：同组同编号（key = 分组 + 编号）才算同一卷段
export type IntakeEntry = {
  group: string
  code: string
  name?: string
  text?: string
  volume?: string
  publication?: string
  note?: string
  withdrawn?: boolean
}

export type ReviewReason = 'conflict' | 'first-contact'
export type KeyState = {
  key: string
  group: string
  code: string
  baseText: string
  internalText: string
  incomingText: string
  review: { reason: ReviewReason; incomingText: string; at: string } | null
  withdrawn: boolean
}

export type IntakeOutcome =
  | 'registered'
  | 'updated'
  | 'unchanged'
  | 'conflict-flagged'
  | 'review-flagged'
  | 'withdrawn-accepted'
  | 'withdrawn-blocked'
  | 'invalid'

export type IntakeReportRow = {
  fileName: string
  group: string
  code: string
  outcome: IntakeOutcome
  detail: string
  at: string
}

export type IntakeBatch = {
  id: string
  fileName: string
  entries: IntakeEntry[]
  receivedAt: string
}

export type IntakeState = {
  keys: KeyState[]
  queue: IntakeBatch[]
  reports: IntakeReportRow[]
}

export type State = { items: Item[]; runs: Snapshot[]; handoffs: Handoff[]; role: Role; intake: IntakeState }
