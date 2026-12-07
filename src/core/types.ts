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

export interface Entry extends EntryValues {
  id: string
  timekeeper: Actor
  actualSeconds: number
  createdAt: Iso
  updatedAt: Iso
  updatedBy: Actor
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
