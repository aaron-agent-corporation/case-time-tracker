import type { DateTimeParts } from '../dateTime'

interface Props {
  label: string // "Start" or "End"
  value: DateTimeParts
  onChange: (v: DateTimeParts) => void
}

export function DateTimeFields({ label, value, onChange }: Props) {
  return (
    <div className="field-row">
      <label>
        {label} date
        <input type="date" value={value.date} onChange={(e) => onChange({ ...value, date: e.target.value })} />
      </label>
      <label>
        {label} time
        <input type="time" value={value.time} onChange={(e) => onChange({ ...value, time: e.target.value })} />
      </label>
    </div>
  )
}
