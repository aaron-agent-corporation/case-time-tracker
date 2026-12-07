export type Iso = string

export interface Actor {
  name: string
  initials: string // stored UPPERCASE
}

export interface Profile extends Actor {
  installId: string
}

export interface EntryValues {
  start: Iso
  end: Iso
  description: string
}

export interface BillingRule {
  incrementMinutes: number
  rounding: 'up' | 'nearest'
  minimumMinutes: number | null
}

/**
 * The latest change to an entry after it was created, by anyone. The description typed when its timer
 * stopped is part of creating it, not an edit.
 */
export interface EditMark {
  by: Actor
  at: Iso
  /** The times the entry was first recorded with. */
  originalStart: Iso
  originalEnd: Iso
}

export interface Entry extends EntryValues {
  id: string
  timekeeper: Actor
  actualSeconds: number
  createdAt: Iso
  updatedAt: Iso
  updatedBy: Actor
  /** Absent when nobody has edited it. */
  edited?: EditMark
}

export interface CaseRef {
  key: string // absolute folder path
  name: string
  locationPath: string
}

export interface OfficeSettings {
  version: 1
  billing: BillingRule
  reviewers: string[]
  timekeepers: Actor[]
}
