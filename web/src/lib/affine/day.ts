// A few dayjs-style date helpers on plain Dates (local time, days as YYYY-MM-DD), so the code
// ported from AFFiNE (which uses dayjs) needs no new dependency. Weeks start on Sunday, as
// dayjs's startOf('week') does by default.

export const JOURNAL_DATE_FORMAT = 'YYYY-MM-DD'
const pad = (n: number) => String(n).padStart(2, '0')

export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseDayKey = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null
}
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
export const startOfWeek = (d: Date) => addDays(startOfDay(d), -d.getDay())
export const endOfWeek = (d: Date) => addDays(startOfWeek(d), 6)
export const sameDay = (a: Date, b: Date) => dayKey(a) === dayKey(b)
export const sameWeek = (a: Date, b: Date) => sameDay(startOfWeek(a), startOfWeek(b))
export const daysInMonth = (year: number, month: number) => new Date(year, month + 1, 0).getDate()
export const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1)
export const addMonths = (d: Date, n: number) => {
  const first = new Date(d.getFullYear(), d.getMonth() + n, 1)
  return new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), daysInMonth(first.getFullYear(), first.getMonth())))
}

/** "Thursday 10 December 2026", the title of a journal page. */
export const journalTitle = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(',', '')
