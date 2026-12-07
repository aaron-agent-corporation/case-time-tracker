import type { Actor, Entry, OfficeSettings } from './types'

const norm = (s: string) => s.trim().toUpperCase()

export function canEdit(actor: Actor, entry: Entry, office: OfficeSettings): boolean {
  const me = norm(actor.initials)
  if (me === norm(entry.timekeeper.initials)) return true
  return office.reviewers.some((r) => norm(r) === me)
}
