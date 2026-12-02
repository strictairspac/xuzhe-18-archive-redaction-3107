import type { Field, Item } from '../core/types'
import { Button, StatusPill } from '../library'
import { keyOfItem } from '../core/domain/intake'

export default function RecordTable({ items, fields, editable, onEdit, reviews }: {
  items: Item[]; fields: Field[]; editable: boolean; onEdit: (item: Item) => void
  reviews?: Map<string, string>
}) {
  if (!items.length) return <div className="empty">没有符合条件的记录。请调整搜索或分组。</div>
  return <div className="table-scroll"><table aria-label="业务记录">
    <thead><tr><th scope="col">记录名称</th><th scope="col">收录状态</th><th scope="col">分组</th>
      {fields.map(field => <th scope="col" key={field.key}>{field.label} {field.unit && <small>{field.unit}</small>}</th>)}
      <th scope="col">备注</th>{editable && <th scope="col">操作</th>}
    </tr></thead>
    <tbody>{items.map(item => {
      const review = reviews?.get(keyOfItem(item))
      return <tr key={item.id} className={review ? 'row-review' : undefined}><th scope="row">{item.name}</th>
        <td>{review ? <StatusPill tone="warn">待核对</StatusPill> : <StatusPill tone="good">已收录</StatusPill>}</td>
        <td>{item.group}</td>
        {fields.map(field => <td key={field.key}>{item.values[field.key]}</td>)}<td>{item.note || '—'}</td>
        {editable && <td><Button className="small-button" onClick={() => onEdit(item)} aria-label={'编辑 ' + item.name}>编辑</Button></td>}
      </tr>
    })}</tbody>
  </table></div>
}
