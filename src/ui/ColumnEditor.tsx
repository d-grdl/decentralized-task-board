import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import type { BoardModel } from '../model/board'
import { defaultColor } from '../model/types'
import type { Column } from '../model/types'
import { ColorPicker, Modal } from './common'

export function ColumnEditor({
  column,
  model,
  close,
}: {
  column?: Column
  model: BoardModel
  close: () => void
}) {
  const [initial] = useState({
    title: column?.title ?? '',
    color: column?.color ?? defaultColor,
    limit: column?.limit ?? 0,
  })
  const [title, setTitle] = useState(initial.title)
  const [color, setColor] = useState(initial.color)
  const [limit, setLimit] = useState(initial.limit)
  return (
    <Modal title={column ? 'Column settings' : 'New column'} close={close}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault()
          if (!title.trim()) return
          if (column) {
            const fields = { title: title.trim(), color, limit }
            model.editColumn(
              column.id,
              Object.fromEntries(
                Object.entries(fields).filter(
                  ([key, value]) => initial[key as keyof typeof initial] !== value,
                ),
              ),
            )
          } else {
            const id = model.addColumn(title.trim(), color)
            if (limit) model.editColumn(id, { limit })
          }
          close()
        }}
      >
        <label>
          Column name
          <input
            autoFocus
            required
            maxLength={120}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          Work in progress limit
          <input
            type="number"
            min={0}
            max={999}
            value={limit}
            onChange={(e) => setLimit(e.target.valueAsNumber || 0)}
          />
          <small>Use 0 for no limit.</small>
        </label>
        <ColorPicker value={color} setColor={setColor} />
        <div className="split">
          {column && (
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (
                  window.confirm('Delete this column? Its tasks will appear in the first remaining column.')
                ) {
                  model.deleteColumn(column.id)
                  close()
                }
              }}
            >
              <Trash2 size={15} /> Delete column
            </button>
          )}
          <button className="primary push-right">Save column</button>
        </div>
      </form>
    </Modal>
  )
}
