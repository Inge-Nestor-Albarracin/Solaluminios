import type { UserRole } from '../api/types'
import { BUSINESS_TIME_ZONE, todayIso } from './format'

export type TaskStatus = 'pending' | 'completed' | 'incomplete'

export interface TaskPerson {
  id: string
  name: string
  role: UserRole
}

export interface Task {
  id: string
  title: string
  description: string | null
  dueAt: string
  completedAt: string | null
  createdAt: string
  assigneeId: string
  createdById: string
  status: TaskStatus
  assignee: TaskPerson
  createdBy: TaskPerson
  // DISPATCH tasks are completed by confirming their dispatch, and
  // DISCOUNT_APPROVAL tasks by answering the request from the quote; both
  // stay pending (overdue) after the deadline.
  kind?:
    | 'GENERAL'
    | 'DISPATCH'
    | 'DISCOUNT_APPROVAL'
    | 'MATERIAL_REQUEST'
    | 'MATERIAL_RECEPTION'
    | 'BILLING'
    | 'ACCESSORY_NOTICE'
    | 'RETURN_APPROVAL'
    | 'RETURN_RECEPTION'
    | 'CREDIT_NOTE'
    | 'UNTRACKED_DELIVERY'
    | 'SALE_PRICE_PENDING'
    // A bundle of a material request found incomplete: marked reviewed.
    | 'INCOMPLETE_BUNDLE'
  // Sales return tasks (authorise / receive / credit note): link only.
  salesReturn?: { id: string; number: string; status: string } | null
  // Accessory purchase to price (to the owner): closes by itself when every
  // line has its enabled price, or by hand to keep the current prices.
  purchaseId?: string | null
  // Accessory notices (to the administrator): marked as seen at any time.
  accessoryVoucher?: { id: string; number: string; kind: 'ENTRY' | 'EXIT' } | null
  // Billing tasks: the order to invoice (completed by recording its invoice).
  salesOrder?: { id: string; number: string; customerName: string; invoiceNumber: string | null } | null
  // Material request tasks: prepare and ship / mark received.
  materialRequest?: { id: string; number: string; status: string } | null
  dispatchId?: string | null
  dispatch?: { id: string; number: string; status: 'OPEN' | 'CONFIRMED' | 'CANCELLED'; salesOrder?: { number: string; customerName: string }; _count?: { comments: number } } | null
  discountRequest?: {
    id: string
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
    requestedPercent: string
    quote: { id: string; number: string }
  } | null
  overdue?: boolean
}

export interface TaskSummary {
  pending: number
  dueSoon: number
  completed: number
  incomplete: number
  serverTime: string
}

// Colombia has no daylight saving time: Bogotá is always UTC-05:00. The API
// requires an explicit offset, so the deadline the user picks is unambiguous.
const BOGOTA_OFFSET = '-05:00'

export function dueAtIso(date: string, time: string): string {
  return `${date}T${time}:00${BOGOTA_OFFSET}`
}

export function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export const DEFAULT_TIME = '18:00'
// Today at 18:00 if still ahead, otherwise tomorrow (Bogotá time).
export function defaultDueDate(): string {
  const today = todayIso()
  return new Date(dueAtIso(today, DEFAULT_TIME)).getTime() > Date.now() + 60_000 ? today : addDaysIso(today, 1)
}

// Calendar day (YYYY-MM-DD) of an instant, in Bogotá.
export function bogotaDay(value: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value))
}

export function bogotaTime(value: string | Date): string {
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: BUSINESS_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value))
}

// How long it took, from when it was assigned until it was done (nights and
// Sundays included): «2 h 15 min», «3 d 4 h».
export function durationText(from: string, to: string): string {
  const minutes = Math.floor((new Date(to).getTime() - new Date(from).getTime()) / 60_000)
  if (minutes < 1) return 'menos de 1 min'
  const [days, hours, rest] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), minutes % 60]
  if (days > 0) return `${days} d${hours ? ` ${hours} h` : ''}`
  if (hours > 0) return `${hours} h${rest ? ` ${rest} min` : ''}`
  return `${rest} min`
}

// Group label for the pending list (weekly view).
export function dayLabel(day: string): string {
  const today = todayIso()
  if (day === today) return 'Hoy'
  if (day === addDaysIso(today, 1)) return 'Mañana'
  const weekday = new Intl.DateTimeFormat('es-CO', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(`${day}T12:00:00Z`))
  return weekday.charAt(0).toUpperCase() + weekday.slice(1)
}

export function sameWeekGroup(day: string): 'week' | 'later' {
  return day <= addDaysIso(todayIso(), 6) ? 'week' : 'later'
}

// "en 3 h", "en 2 días", "hace 5 min".
export function relative(to: string, now: number = Date.now()): string {
  const diff = new Date(to).getTime() - now
  const abs = Math.abs(diff)
  const minutes = Math.round(abs / 60000)
  const text =
    minutes < 1
      ? 'menos de 1 min'
      : minutes < 60
        ? `${minutes} min`
        : minutes < 48 * 60
          ? `${Math.round(minutes / 60)} h`
          : `${Math.round(minutes / 1440)} días`
  return diff >= 0 ? `en ${text}` : `hace ${text}`
}
