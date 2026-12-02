import { useMemo, useState } from 'react'
import { meta } from '../core/workspace'
import { groupNames, matchingRecords } from '../core/records'
import { emptyRecord } from '../core/validation'
import { keyOfItem, pendingReviews } from '../core/domain/intake'
import type { Item } from '../core/types'
import { fields } from '../domain/records'
import { Button } from '../library'
import { useWorkspace, workspace } from '../store'
import SectionHead from '../components/SectionHead'
import RecordTable from '../components/RecordTable'
import RecordEditor from '../components/RecordEditor'
import IntakePanel from '../components/IntakePanel'

export default function Records() {
  const { items, role, intake } = useWorkspace()
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [onlyReviews, setOnlyReviews] = useState(false)
  const [edited, setEdited] = useState<Item>()
  const editable = role === 'operator'
  const visible = matchingRecords(items, query, group)
  const reviewMap = useMemo(() => new Map(pendingReviews(intake).map(tracked => [tracked.key, tracked.review?.reason ?? ''])), [intake])
  const shown = onlyReviews ? visible.filter(item => reviewMap.has(keyOfItem(item))) : visible

  return <main>
    <SectionHead title={meta.modules[1]} hint="收录外采来件并复核样本文段。演算可直接引用这里的记录。">
      {editable && <Button primary onClick={() => setEdited(emptyRecord(fields))}>新增记录</Button>}
    </SectionHead>
    <IntakePanel />
    <section className="panel records-panel">
      <div className="filters">
        <label className="field"><span>搜索记录</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="名称、分组、编号、备注或字段值" /></label>
        <label className="field"><span>分组</span><select value={group} onChange={event => setGroup(event.target.value)}><option value="">全部分组</option>
          {groupNames(items).map(name => <option key={name}>{name}</option>)}</select></label>
        <label className="field filter-check"><input type="checkbox" checked={onlyReviews} onChange={event => setOnlyReviews(event.target.checked)} />仅看待核对</label>
        <small>{shown.length} / {items.length} 条{reviewMap.size > 0 && ` · 待核对 ${reviewMap.size} 条`}</small>
      </div>
      <RecordTable items={shown} fields={fields} editable={editable} onEdit={setEdited} reviews={reviewMap} />
    </section>
    {edited && editable && <RecordEditor source={edited} onSave={workspace.save} onRemove={workspace.remove} onClose={() => setEdited(undefined)} />}
  </main>
}
