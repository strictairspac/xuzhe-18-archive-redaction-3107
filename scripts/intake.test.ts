import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyEntry,
  discardBatch,
  emptyIntake,
  enqueueIntake,
  keyOfItem,
  parseIntakeFile,
  processHeadBatch,
  resolveReview,
  reviewForItem,
  syncIntakeOnSave,
} from '../src/core/domain/intake.ts'
import type { IntakeEntry, Item, State } from '../src/core/types.ts'

if (!globalThis.crypto?.randomUUID) {
  globalThis.crypto = { randomUUID: () => 'id-' + Math.random().toString(36).slice(2, 10) } as Crypto
}

function stateWith(items: Item[]): State {
  return { items, runs: [], handoffs: [], role: 'operator', intake: emptyIntake() }
}

function item(group: string, code: string, text: string, extra: Partial<Item> = {}): Item {
  return { id: group + '-' + code, name: group + code, group, values: { code, text, volume: '', publication: '馆内校读' }, note: '', ...extra }
}

function entry(group: string, code: string, text: string | undefined, rest: Partial<IntakeEntry> = {}): IntakeEntry {
  return { group, code, ...(text === undefined ? {} : { text }), ...rest }
}

const G = '募集联络卷'
const base = '甲乙丙丁戊'
const internalV2 = '甲乙丙丁戊-馆内改'
const incomingV2 = '甲乙丙丁戊-来件改'

test('解析：对象、数组、包裹对象与 JSONL 都能识别', () => {
  assert.equal(parseIntakeFile(JSON.stringify({ group: G, code: '01' })).length, 1)
  assert.equal(parseIntakeFile(JSON.stringify([{ group: G, code: '01' }, { group: G, code: '02' }])).length, 2)
  assert.equal(parseIntakeFile(JSON.stringify({ entries: [{ group: G, code: '03' }] })).length, 1)
  const jsonl = JSON.stringify({ group: G, code: '01' }) + '\n' + JSON.stringify({ group: G, code: '02' })
  assert.equal(parseIntakeFile(jsonl).length, 2)
  assert.throws(() => parseIntakeFile('{bad json'))
  assert.throws(() => parseIntakeFile(JSON.stringify({ group: G })))
})

test('新编号直接收录，重试同一条不新增卷段', () => {
  let state = stateWith([])
  const first = applyEntry(state.items, state.intake, entry(G, '01', base))
  state = { ...state, items: first.items, intake: first.intake }
  assert.equal(first.outcome, 'registered')
  assert.equal(state.items.length, 1)

  const retry = applyEntry(state.items, state.intake, entry(G, '01', base))
  state = { ...state, items: retry.items, intake: retry.intake }
  assert.equal(retry.outcome, 'unchanged')
  assert.equal(state.items.length, 1)
})

test('只有来件改过则沿用来件，基线推进', () => {
  let state = stateWith([item(G, '01', base)])
  const first = applyEntry(state.items, state.intake, entry(G, '01', base))
  state = { ...state, items: first.items, intake: first.intake }
  const changed = applyEntry(state.items, state.intake, entry(G, '01', incomingV2))
  state = { ...state, items: changed.items, intake: changed.intake }
  assert.equal(changed.outcome, 'updated')
  assert.equal(state.items[0].values.text, incomingV2)
  // 再次重试不重复收录
  const again = applyEntry(state.items, state.intake, entry(G, '01', incomingV2))
  assert.equal(again.outcome, 'unchanged')
  assert.equal(again.items.length, 1)
})

test('首次来件与馆内稿不同：保留馆内稿并标记 first-contact', () => {
  let state = stateWith([item(G, '01', base)])
  const result = applyEntry(state.items, state.intake, entry(G, '01', incomingV2))
  state = { ...state, items: result.items, intake: result.intake }
  assert.equal(result.outcome, 'review-flagged')
  assert.equal(state.items[0].values.text, base)
  assert.equal(reviewForItem(state.intake, state.items[0])?.reason, 'first-contact')
})

test('两边都改过且内容不同：保留馆内稿并标记 conflict', () => {
  let state = stateWith([item(G, '01', base)])
  let step = applyEntry(state.items, state.intake, entry(G, '01', base))
  state = { ...state, items: step.items, intake: step.intake }
  // 馆内修订
  const edited = { ...state.items[0], values: { ...state.items[0].values, text: internalV2 } }
  state = { ...state, items: [edited], intake: syncIntakeOnSave(state.intake, edited, state.items[0]) }
  // 来件也修订且内容不同
  const conflict = applyEntry(state.items, state.intake, entry(G, '01', incomingV2))
  state = { ...state, items: conflict.items, intake: conflict.intake }
  assert.equal(conflict.outcome, 'conflict-flagged')
  assert.equal(state.items[0].values.text, internalV2)
  assert.equal(reviewForItem(state.intake, state.items[0])?.reason, 'conflict')

  // 采用来件
  const adopted = resolveReview(state, keyOfItem(state.items[0]), 'adopt')
  assert.equal(adopted.error, '')
  state = adopted.state
  assert.equal(state.items[0].values.text, incomingV2)
  assert.equal(reviewForItem(state.intake, state.items[0]), null)

  // 维持馆内稿路径
  step = applyEntry(state.items, state.intake, entry(G, '02', base))
  state = { ...state, items: step.items, intake: step.intake }
  const edited2 = { ...state.items.find(row => keyOfItem(row) === keyOfItem(item(G, '02', '')))!, values: { code: '02', text: internalV2, volume: '', publication: '馆内校读' } }
  state = { ...state, items: state.items.map(row => row.id === edited2.id ? edited2 : row), intake: syncIntakeOnSave(state.intake, edited2, state.items.find(row => row.id === edited2.id)) }
  const flag = applyEntry(state.items, state.intake, entry(G, '02', incomingV2))
  state = { ...state, items: flag.items, intake: flag.intake }
  assert.equal(flag.outcome, 'conflict-flagged')
  const kept = resolveReview(state, keyOfItem(edited2), 'keep')
  assert.equal(kept.error, '')
  state = kept.state
  assert.equal(state.items.find(row => row.id === edited2.id)?.values.text, internalV2)
  assert.equal(reviewForItem(state.intake, state.items.find(row => row.id === edited2.id)!), null)
})

test('两边都改过但改后内容一致：自动收敛', () => {
  let state = stateWith([item(G, '01', base)])
  let step = applyEntry(state.items, state.intake, entry(G, '01', base))
  state = { ...state, items: step.items, intake: step.intake }
  const edited = { ...state.items[0], values: { ...state.items[0].values, text: internalV2 } }
  state = { ...state, items: [edited], intake: syncIntakeOnSave(state.intake, edited, state.items[0]) }
  const same = applyEntry(state.items, state.intake, entry(G, '01', internalV2))
  state = { ...state, items: same.items, intake: same.intake }
  assert.equal(same.outcome, 'updated')
  assert.equal(reviewForItem(state.intake, state.items[0]), null)
})

test('撤回后再次送来的稿不重新入册；重复撤回也不重复处理', () => {
  let state = stateWith([item(G, '01', base)])
  let step = applyEntry(state.items, state.intake, entry(G, '01', base))
  state = { ...state, items: step.items, intake: step.intake }
  const withdraw = applyEntry(state.items, state.intake, entry(G, '01', undefined, { withdrawn: true }))
  state = { ...state, items: withdraw.items, intake: withdraw.intake }
  assert.equal(withdraw.outcome, 'withdrawn-accepted')
  assert.equal(state.items.length, 0)
  const blocked = applyEntry(state.items, state.intake, entry(G, '01', base))
  assert.equal(blocked.outcome, 'withdrawn-blocked')
  assert.equal(blocked.items.length, 0)
  const repeated = applyEntry(state.items, state.intake, entry(G, '01', undefined, { withdrawn: true }))
  assert.equal(repeated.outcome, 'withdrawn-blocked')
})

test('仅元数据来件更新登记字段但保留正文', () => {
  let state = stateWith([item(G, '01', base)])
  let step = applyEntry(state.items, state.intake, entry(G, '01', base))
  state = { ...state, items: step.items, intake: step.intake }
  const metaOnly = applyEntry(state.items, state.intake, entry(G, '01', undefined, { volume: '甲卷 99', publication: '公开候选' }))
  state = { ...state, items: metaOnly.items, intake: metaOnly.intake }
  assert.equal(metaOnly.outcome, 'updated')
  assert.equal(state.items[0].values.text, base)
  assert.equal(state.items[0].values.volume, '甲卷 99')
  assert.equal(state.items[0].values.publication, '公开候选')
})

test('同组不同编号视为不同卷段；不同组相同编号也视为不同卷段', () => {
  let state = stateWith([])
  const a = applyEntry(state.items, state.intake, entry(G, '01', base))
  state = { ...state, items: a.items, intake: a.intake }
  const b = applyEntry(state.items, state.intake, entry(G, '02', base))
  state = { ...state, items: b.items, intake: b.intake }
  const c = applyEntry(state.items, state.intake, entry('社区口述卷', '01', base))
  state = { ...state, items: c.items, intake: c.intake }
  assert.equal(state.items.length, 3)
  assert.equal(state.intake.keys.length, 3)
})

test('中断恢复：队列落盘后逐批处理，剩余批次可恢复，整体幂等', () => {
  let state = stateWith([])
  state = { ...state, intake: enqueueIntake(state.intake, 'a.json', [entry(G, '01', base), entry(G, '02', base)]) }
  state = { ...state, intake: enqueueIntake(state.intake, 'b.json', [entry(G, '03', base)]) }
  assert.equal(state.intake.queue.length, 2)

  // 只处理队首一批（模拟收录中断，第二批仍在队列）
  const head = processHeadBatch(state)!
  state = head.state
  assert.equal(head.rows.length, 2)
  assert.equal(state.items.length, 2)
  assert.equal(state.intake.queue.length, 1)

  // 恢复后处理剩余批次
  const rest = processHeadBatch(state)!
  state = rest.state
  assert.equal(rest.rows[0].outcome, 'registered')
  assert.equal(state.items.length, 3)
  assert.equal(state.intake.queue.length, 0)

  // 重新投递相同文件：已收卷段不新增
  state = { ...state, intake: enqueueIntake(state.intake, 'a-retry.json', [entry(G, '01', base), entry(G, '02', base)]) }
  const retry = processHeadBatch(state)!
  state = retry.state
  assert.deepEqual(retry.rows.map(row => row.outcome), ['unchanged', 'unchanged'])
  assert.equal(state.items.length, 3)

  // 移出队列
  state = { ...state, intake: enqueueIntake(state.intake, 'c.json', [entry(G, '09', base)]) }
  state = { ...state, intake: discardBatch(state.intake, state.intake.queue[0].id) }
  assert.equal(state.intake.queue.length, 0)
  assert.equal(state.items.length, 3)
})

test('馆内手工保存会建立/更新基线，改回原文不触发误报', () => {
  let state = stateWith([])
  const created = item(G, '01', base)
  state = { ...state, items: [created], intake: syncIntakeOnSave(state.intake, created, undefined) }
  assert.equal(state.intake.keys[0].internalText, base)
  const edited = { ...created, values: { ...created.values, text: internalV2 } }
  state = { ...state, items: [edited], intake: syncIntakeOnSave(state.intake, edited, created) }
  // 来件与馆内新稿一致：不应冲突
  const same = applyEntry(state.items, state.intake, entry(G, '01', internalV2))
  assert.notEqual(same.outcome, 'conflict-flagged')
})
