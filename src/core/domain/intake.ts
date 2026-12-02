import type { IntakeEntry, IntakeState, IntakeBatch, IntakeReportRow, IntakeOutcome, Item, KeyState, ReviewReason, State, Tone } from '../types'

// 同组同编号才算同一卷段
export function intakeKey(group: string, code: string) {
  return group.trim() + '::' + code.trim()
}

export function keyOfItem(item: Item) {
  return intakeKey(item.group, String(item.values.code ?? ''))
}

export function emptyIntake(): IntakeState {
  return { keys: [], queue: [], reports: [] }
}

export function itemText(item: Item | undefined): string {
  return item ? String(item.values.text ?? '') : ''
}

const PUBLICATION_OPTIONS = ['公开候选', '馆内校读']
const REPORTS_LIMIT = 20

export const outcomeMeta: Record<IntakeOutcome, { label: string; tone: Tone }> = {
  registered: { label: '新收录', tone: 'good' },
  updated: { label: '已沿用来件', tone: 'good' },
  unchanged: { label: '内容相同', tone: 'neutral' },
  'conflict-flagged': { label: '待核对·两边都改', tone: 'warn' },
  'review-flagged': { label: '待核对·馆内已有稿', tone: 'warn' },
  'withdrawn-accepted': { label: '已撤回', tone: 'neutral' },
  'withdrawn-blocked': { label: '撤回拦截', tone: 'warn' },
  invalid: { label: '未收录', tone: 'warn' },
}

export const reviewReasonText: Record<ReviewReason, string> = {
  conflict: '馆内稿与来件均已修订且内容不同，暂保留馆内稿，请核对后采用来件或维持馆内稿。',
  'first-contact': '首次来件与馆内同组同编号卷段内容不同，为避免覆盖馆内修订，暂保留馆内稿，请核对。',
}

function nowISO() {
  return new Date().toISOString()
}

function replaceAt<T>(list: T[], index: number, value: T): T[] {
  return list.map((row, i) => i === index ? value : row)
}

// ---------- 来件文件解析 ----------

export function normalizeEntry(raw: unknown): IntakeEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  const group = typeof record.group === 'string' ? record.group.trim() : ''
  const code = typeof record.code === 'string' ? record.code.trim() : ''
  if (!group || !code) return null
  const textField = (key: string) => typeof record[key] === 'string' ? (record[key] as string).trim() : undefined
  const entry: IntakeEntry = { group, code }
  const name = textField('name')
  if (name) entry.name = name
  const text = textField('text')
  if (text !== undefined) entry.text = text
  const volume = textField('volume')
  if (volume !== undefined) entry.volume = volume
  const note = textField('note')
  if (note !== undefined) entry.note = note
  const publication = textField('publication')
  if (publication !== undefined) entry.publication = publication
  if (record.withdrawn === true) entry.withdrawn = true
  return entry
}

function parseRows(text: string): unknown[] {
  try {
    const payload: unknown = JSON.parse(text)
    if (Array.isArray(payload)) return payload
    if (payload && typeof payload === 'object' && Array.isArray((payload as Record<string, unknown>).entries)) {
      return (payload as { entries: unknown[] }).entries
    }
    return [payload]
  } catch {
    // 整体不是 JSON 时，按逐行 JSON（JSONL/NDJSON）再试一次
    const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    if (lines.length < 2) throw new Error('文件不是有效的 JSON 或 JSONL，请检查来件格式。')
    return lines.map((line, index) => {
      try {
        return JSON.parse(line)
      } catch {
        throw new Error('第 ' + (index + 1) + ' 行不是有效的 JSON，已停止收录。')
      }
    })
  }
}

export function parseIntakeFile(content: string): IntakeEntry[] {
  const text = content.trim()
  if (!text) throw new Error('文件内容为空，未收录任何卷段。')
  const rows = parseRows(text)
  const entries: IntakeEntry[] = []
  for (const [index, raw] of rows.entries()) {
    const entry = normalizeEntry(raw)
    if (!entry) throw new Error('第 ' + (index + 1) + ' 条来件缺少分组或编号，已停止收录。')
    entries.push(entry)
  }
  if (!entries.length) throw new Error('文件中没有可收录的来件。')
  return entries
}

// ---------- 在册记录的构造与补丁 ----------

function buildItem(entry: IntakeEntry, textOverride?: string): Item {
  return {
    id: crypto.randomUUID(),
    name: entry.name?.trim() || (entry.group + '·' + entry.code + ' 来件'),
    group: entry.group,
    values: {
      code: entry.code,
      text: textOverride ?? entry.text ?? '',
      volume: entry.volume ?? '',
      publication: entry.publication && PUBLICATION_OPTIONS.includes(entry.publication) ? entry.publication : '馆内校读',
    },
    note: entry.note ?? '',
  }
}

function patchItem(item: Item, entry: IntakeEntry, keepText: boolean, textOverride?: string): Item {
  const values: Item['values'] = { ...item.values, code: entry.code }
  if (!keepText) values.text = textOverride ?? entry.text ?? values.text
  if (entry.volume !== undefined) values.volume = entry.volume
  if (entry.publication && PUBLICATION_OPTIONS.includes(entry.publication)) values.publication = entry.publication
  return {
    ...item,
    name: entry.name?.trim() || item.name,
    group: entry.group,
    values,
    // 备注保留馆内批注，新登记时才用来件备注
    note: item.note || entry.note || '',
  }
}

// ---------- 单条来件的三向比对收录 ----------

type ApplyResult = { items: Item[]; intake: IntakeState; outcome: IntakeOutcome; detail: string }

export function applyEntry(items: Item[], intake: IntakeState, entry: IntakeEntry): ApplyResult {
  const key = intakeKey(entry.group, entry.code)
  const at = nowISO()
  const keys = [...intake.keys]
  const keyIndex = keys.findIndex(row => row.key === key)
  const tracked = keyIndex >= 0 ? keys[keyIndex] : undefined
  const itemIndex = items.findIndex(item => keyOfItem(item) === key)
  const item = itemIndex >= 0 ? items[itemIndex] : undefined

  // 卷段一旦撤回，此前交过的稿再送来也不重新入册
  if (tracked?.withdrawn) {
    return entry.withdrawn
      ? { items, intake, outcome: 'withdrawn-blocked', detail: '卷段此前已撤回，重复撤回通知不再处理。' }
      : { items, intake, outcome: 'withdrawn-blocked', detail: '卷段已撤回，再次送来的稿不重新入册。' }
  }

  // 新到的撤回通知：移出在册卷段并永久登记撤回
  if (entry.withdrawn) {
    const currentText = itemText(item)
    const nextKey: KeyState = {
      key, group: entry.group, code: entry.code,
      baseText: tracked?.baseText ?? currentText,
      internalText: tracked?.internalText ?? currentText,
      incomingText: tracked?.incomingText ?? entry.text ?? '',
      review: null, withdrawn: true,
    }
    if (keyIndex >= 0) keys[keyIndex] = nextKey
    else keys.push(nextKey)
    return {
      items: item ? items.filter(row => row.id !== item.id) : items,
      intake: { ...intake, keys },
      outcome: 'withdrawn-accepted',
      detail: item ? '撤回通知已登记，在册卷段移出。' : '撤回通知已登记，该编号之后不再入册。',
    }
  }

  if (entry.publication && !PUBLICATION_OPTIONS.includes(entry.publication)) {
    return { items, intake, outcome: 'invalid', detail: '出卷范围取值无法识别（应为公开候选或馆内校读），本条未收录。' }
  }

  const metadataOnly = entry.text === undefined

  // 首次接触该编号
  if (!tracked) {
    const incoming = entry.text ?? ''
    if (!item) {
      keys.push({ key, group: entry.group, code: entry.code, baseText: incoming, internalText: incoming, incomingText: incoming, review: null, withdrawn: false })
      return { items: [...items, buildItem(entry)], intake: { ...intake, keys }, outcome: 'registered', detail: '新编号，已按来件收录。' }
    }
    const currentText = itemText(item)
    if (incoming && incoming !== currentText) {
      keys.push({ key, group: entry.group, code: entry.code, baseText: currentText, internalText: currentText, incomingText: incoming, review: { reason: 'first-contact', incomingText: incoming, at }, withdrawn: false })
      return { items: replaceAt(items, itemIndex, patchItem(item, entry, true)), intake: { ...intake, keys }, outcome: 'review-flagged', detail: '馆内已有同组同编号卷段且内容不同，沿用馆内稿并标记待核对。' }
    }
    keys.push({ key, group: entry.group, code: entry.code, baseText: currentText, internalText: currentText, incomingText: incoming, review: null, withdrawn: false })
    if (metadataOnly) {
      return { items: replaceAt(items, itemIndex, patchItem(item, entry, true)), intake: { ...intake, keys }, outcome: 'updated', detail: '来件未改正文，登记字段已更新。' }
    }
    return { items, intake: { ...intake, keys }, outcome: 'registered', detail: '馆内已有同编号卷段且内容一致，已建立对照。' }
  }

  // 已有基线：与上次收录时做三向比对
  const incoming = entry.text ?? tracked.incomingText
  const internalChanged = tracked.internalText !== tracked.baseText
  const incomingChanged = incoming !== tracked.incomingText

  if (!incomingChanged) {
    if (metadataOnly) {
      const nextItems = item ? replaceAt(items, itemIndex, patchItem(item, entry, true)) : items
      return { items: nextItems, intake, outcome: 'updated', detail: '来件正文与上次收录相同，登记字段已更新。' }
    }
    return { items, intake, outcome: 'unchanged', detail: '来件内容与上次收录相同，未新增卷段。' }
  }

  if (!internalChanged) {
    // 只有来件改过：沿用来件一边
    const nextKey: KeyState = { ...tracked, baseText: incoming, internalText: incoming, incomingText: incoming, review: null }
    keys[keyIndex] = nextKey
    if (!item) {
      return { items: [...items, buildItem(entry, incoming)], intake: { ...intake, keys }, outcome: 'registered', detail: '在册记录此前被移除，按最新来件重新登记。' }
    }
    return { items: replaceAt(items, itemIndex, patchItem(item, entry, false, incoming)), intake: { ...intake, keys }, outcome: 'updated', detail: '仅来件修订，已沿用来件稿。' }
  }

  // 两边都改过
  if (incoming === tracked.internalText) {
    // 改后内容一致：自动收敛，清掉待核对
    const nextKey: KeyState = { ...tracked, baseText: incoming, incomingText: incoming, review: null }
    keys[keyIndex] = nextKey
    const nextItems = item
      ? replaceAt(items, itemIndex, patchItem(item, entry, false, incoming))
      : [...items, buildItem(entry, incoming)]
    return { items: nextItems, intake: { ...intake, keys }, outcome: 'updated', detail: '两边修订后内容一致，已合并并清除待核对。' }
  }

  // 两边都改过且内容不同：保留馆内稿，标明待核对原因
  const nextKey: KeyState = { ...tracked, incomingText: incoming, review: { reason: 'conflict', incomingText: incoming, at } }
  keys[keyIndex] = nextKey
  const nextItems = item ? replaceAt(items, itemIndex, patchItem(item, entry, true)) : items
  return { items: nextItems, intake: { ...intake, keys }, outcome: 'conflict-flagged', detail: '馆内稿与来件均已修订且内容不同，保留馆内稿并标记待核对。' }
}

// ---------- 待处理队列：中断恢复与幂等重试 ----------

export function enqueueIntake(intake: IntakeState, fileName: string, entries: IntakeEntry[]): IntakeState {
  const batch: IntakeBatch = { id: crypto.randomUUID(), fileName, entries, receivedAt: nowISO() }
  return { ...intake, queue: [...intake.queue, batch] }
}

export function pendingCount(intake: IntakeState): number {
  return intake.queue.reduce((sum, batch) => sum + batch.entries.length, 0)
}

// 处理队首的一整批；每批由调用方落盘，中断后剩余批次仍在队列里可恢复
export function processHeadBatch(state: State): { state: State; batch: IntakeBatch; rows: IntakeReportRow[] } | undefined {
  const batch = state.intake.queue[0]
  if (!batch) return undefined
  let items = state.items
  let intake = state.intake
  const rows: IntakeReportRow[] = []
  for (const entry of batch.entries) {
    const result = applyEntry(items, intake, entry)
    items = result.items
    intake = result.intake
    rows.push({ fileName: batch.fileName, group: entry.group, code: entry.code, outcome: result.outcome, detail: result.detail, at: nowISO() })
  }
  const reports = [...rows, ...intake.reports].slice(0, REPORTS_LIMIT)
  return {
    state: { ...state, items, intake: { ...intake, queue: intake.queue.slice(1), reports } },
    batch,
    rows,
  }
}

export function discardBatch(intake: IntakeState, batchId: string): IntakeState {
  return { ...intake, queue: intake.queue.filter(batch => batch.id !== batchId) }
}

// ---------- 待核对的人工处理 ----------

export function reviewForItem(intake: IntakeState, item: Item) {
  return intake.keys.find(row => row.key === keyOfItem(item))?.review ?? null
}

export function pendingReviews(intake: IntakeState): Array<KeyState> {
  return intake.keys.filter(row => row.review && !row.withdrawn)
}

export function resolveReview(state: State, key: string, action: 'adopt' | 'keep'): { state: State; error: string } {
  const keyIndex = state.intake.keys.findIndex(row => row.key === key)
  if (keyIndex < 0) return { state, error: '没有找到该卷段的对照记录。' }
  const tracked = state.intake.keys[keyIndex]
  if (!tracked.review) return { state, error: '该卷段没有待核对事项。' }
  const keys = [...state.intake.keys]
  const itemIndex = state.items.findIndex(item => keyOfItem(item) === key)

  if (action === 'adopt') {
    if (itemIndex < 0) return { state, error: '在册卷段已不存在，无法采用来件；可维持馆内稿后关闭核对。' }
    const incoming = tracked.review.incomingText
    keys[keyIndex] = { ...tracked, baseText: incoming, internalText: incoming, review: null }
    const item = state.items[itemIndex]
    const items = replaceAt(state.items, itemIndex, { ...item, values: { ...item.values, text: incoming } })
    return { state: { ...state, items, intake: { ...state.intake, keys } }, error: '' }
  }

  const currentText = itemIndex >= 0 ? itemText(state.items[itemIndex]) : tracked.internalText
  keys[keyIndex] = { ...tracked, baseText: currentText, internalText: currentText, review: null }
  return { state: { ...state, intake: { ...state.intake, keys } }, error: '' }
}

// ---------- 馆内手工增改与对照基线联动 ----------

export function syncIntakeOnSave(intake: IntakeState, saved: Item, previous: Item | undefined): IntakeState {
  let keys = intake.keys
  if (previous) {
    const oldKey = keyOfItem(previous)
    const newKey = keyOfItem(saved)
    if (oldKey !== newKey) keys = keys.filter(row => row.key !== oldKey)
  }
  const key = keyOfItem(saved)
  const text = itemText(saved)
  const index = keys.findIndex(row => row.key === key)
  if (index < 0) {
    const created: KeyState = { key, group: saved.group, code: String(saved.values.code ?? ''), baseText: text, internalText: text, incomingText: text, review: null, withdrawn: false }
    return { ...intake, keys: [...keys, created] }
  }
  const current = keys[index]
  // 待核对不随普通编辑消失：仅当馆内把正文改成与来件一致时自动收敛，
  // 否则保留核对事项，交人工在面板上处理。
  const review = current.review && text !== current.review.incomingText ? current.review : null
  keys = [...keys]
  keys[index] = { ...current, group: saved.group, code: String(saved.values.code ?? ''), internalText: text, review, withdrawn: false }
  return { ...intake, keys }
}
