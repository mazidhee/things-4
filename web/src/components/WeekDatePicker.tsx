// Ported from AFFiNE (https://github.com/toeverything/AFFiNE),
// packages/frontend/component/src/ui/date-picker/week-date-picker.tsx (+ .css.tsx → styles/affine.css)
// Copyright (c) 2022-present TOEVERYTHING PTE. LTD. and its affiliates. MIT License (see THIRD_PARTY_NOTICES.md).
// Changes: dayjs replaced by lib/affine/day, vanilla-extract styles moved to plain CSS, AFFiNE's
// IconButton/icons replaced by plain buttons, observeResize by a ResizeObserver; a dot marks days
// that have a journal page (from AFFiNE's journal panel).

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes } from 'react'
import { addDays, dayKey, endOfWeek, parseDayKey, sameDay, sameWeek, startOfDay, startOfWeek } from '../lib/affine/day'

export interface WeekDatePickerProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  value?: string
  onChange?: (value: string) => void
  /** Days (YYYY-MM-DD) to mark with a dot. */
  marked?: Set<string>
}

// TODO(catsjuice): i18n
const weekDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const toDay = (value?: string) => (value && parseDayKey(value)) || startOfDay(new Date())

export const WeekDatePicker = memo(function WeekDatePicker({ value, onChange, marked, className, ...attrs }: WeekDatePickerProps) {
  const weekRef = useRef<HTMLDivElement | null>(null)

  const [cursor, setCursor] = useState(() => toDay(value))
  const [dense, setDense] = useState(false)
  const [viewPortSize, setViewPortSize] = useState(7)

  const range = useMemo(() => {
    if (viewPortSize === 7) return [0, 7]
    const cursorIndex = cursor.getDay()
    let start = Math.max(0, cursorIndex - Math.floor(viewPortSize / 2))
    const end = Math.min(7, start + viewPortSize)
    if (end === 7) start = 7 - viewPortSize
    return [start, end]
  }, [cursor, viewPortSize])
  const allDays = useMemo(() => Array.from({ length: 7 }).map((_, index) => addDays(startOfWeek(cursor), index)), [cursor])
  const displayDays = useMemo(() => allDays.slice(...range), [allDays, range])

  const onNext = useCallback(() => {
    const viewPortSize = displayDays.length
    if (viewPortSize === 7) setCursor(c => addDays(c, 7))
    else {
      setCursor(c => {
        // last day of week is visible, move to next weeks
        if (sameDay(displayDays[displayDays.length - 1], endOfWeek(c))) {
          return addDays(startOfWeek(addDays(c, 7)), Math.floor(viewPortSize / 2))
        }
        let nextDay = addDays(c, viewPortSize)
        if (!sameWeek(nextDay, c)) nextDay = endOfWeek(c)
        return nextDay
      })
    }
  }, [displayDays])
  const onPrev = useCallback(() => {
    const viewPortSize = displayDays.length
    if (viewPortSize === 7) setCursor(c => addDays(c, -7))
    else
      setCursor(c => {
        // first day of week is visible, move to prev weeks
        if (sameDay(displayDays[0], startOfWeek(c))) {
          return addDays(endOfWeek(addDays(c, -7)), -(Math.floor(viewPortSize / 2) - 1))
        }
        let prevDay = addDays(c, -viewPortSize)
        if (!sameWeek(prevDay, c)) prevDay = startOfWeek(c)
        return prevDay
      })
  }, [displayDays])
  const onDayClick = useCallback((day: Date) => { onChange?.(dayKey(day)) }, [onChange])

  // Observe weekRef to update viewPortSize
  useEffect(() => {
    const el = weekRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width
      if (!width) return
      const minWidth = 30
      const gap = 4
      const viewPortCount = Math.floor(width / (minWidth + gap))
      setViewPortSize(Math.max(1, Math.min(viewPortCount, 7)))
      setDense(width < 300)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // when value changes, reset cursor
  useEffect(() => { if (value) setCursor(toDay(value)) }, [value])

  const focusCursorCell = useCallback(() => {
    weekRef.current?.querySelector<HTMLButtonElement>('button[tabIndex="0"]')?.focus()
  }, [])

  useLayoutEffect(() => {
    if (!weekRef.current) return
    const el = weekRef.current
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
      e.preventDefault()
      e.stopPropagation()
      setCursor(cursor => addDays(cursor, e.key === 'ArrowLeft' ? -1 : 1))
      setTimeout(focusCursorCell)
    }
    el.addEventListener('keydown', onKeyDown)
    return () => el.removeEventListener('keydown', onKeyDown)
  }, [focusCursorCell, onNext, onPrev])

  return (
    <div className={`xweek ${className ?? ''}`} {...attrs}>
      <button className="xweek-nav" onClick={onPrev} aria-label="Previous week" data-testid="week-picker-prev">‹</button>
      <div ref={weekRef} className="xweek-days">
        {displayDays.map(day => (
          <Cell key={dayKey(day)} dense={dense} value={value} day={day} cursor={cursor} marked={!!marked?.has(dayKey(day))} onClick={onDayClick} />
        ))}
      </div>
      <button className="xweek-nav" onClick={onNext} aria-label="Next week" data-testid="week-picker-next">›</button>
    </div>
  )
})

interface CellProps {
  dense: boolean
  day: Date
  cursor: Date
  value?: string
  marked: boolean
  onClick: (day: Date) => void
}
const Cell = ({ day, dense, value, cursor, marked, onClick }: CellProps) => {
  const isActive = dayKey(day) === value
  const isCurrentMonth = day.getMonth() === cursor.getMonth()
  const isToday = sameDay(day, new Date())
  const label = weekDays[day.getDay()]

  return (
    <button
      tabIndex={sameDay(cursor, day) ? 0 : -1}
      data-testid="week-picker-day"
      aria-label={dayKey(day)}
      data-active={isActive}
      data-curr-month={isCurrentMonth}
      data-today={isToday}
      data-value={dayKey(day)}
      className="xweek-day"
      onClick={() => onClick(day)}
    >
      <div className="xweek-dow">{dense ? label.slice(0, 1) : label}</div>
      <div className="xweek-date">{day.getDate()}</div>
      {marked && !isActive && <i className="xweek-dot" />}
    </button>
  )
}
