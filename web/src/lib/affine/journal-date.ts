// Ported from AFFiNE (https://github.com/toeverything/AFFiNE),
// packages/frontend/core/src/modules/journal/suggest-journal-date.ts
// Copyright (c) 2022-present TOEVERYTHING PTE. LTD. and its affiliates. MIT License (see THIRD_PARTY_NOTICES.md).
// Changes: dayjs replaced by the helpers in ./day, AFFiNE's i18n strings written out in English.

import { addDays, daysInMonth, dayKey, startOfWeek } from './day'
import { fuzzyMatch } from './fuzzy-match'

// todo: infer locale from user's locale?
const monthNames = Array.from({ length: 12 }, (_, index) =>
  new Intl.DateTimeFormat('en-US', { month: 'long' }).format(
    new Date(2024, index)
  )
)

// todo: infer locale from user's locale?
const weekDayNames = Array.from({ length: 7 }, (_, index) =>
  new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(
    new Date(2024, 0, index)
  )
)

export type JournalDateSuggestion = {
  dateString: string
  alias?: string
}

const MATCH_NONE = 0
const MATCH_SUBSEQUENCE = 1
const MATCH_CONTAINS = 2
const MATCH_PREFIX = 3

function normalizeQuery(value: string) {
  return value.trim().toLowerCase().split(' ').join('')
}

/**
 * Scores how closely an alias answers the query. A prefix beats a contiguous run,
 * a contiguous run beats a scattered subsequence, so "nextsa" reaches "next
 * saturday" instead of stopping at the s and the a inside "sunday".
 */
function matchScore(alias: string, query: string) {
  if (!fuzzyMatch(alias, query, true)) {
    return MATCH_NONE
  }

  const index = normalizeQuery(alias).indexOf(query)
  if (index === 0) {
    return MATCH_PREFIX
  }

  return index > 0 ? MATCH_CONTAINS : MATCH_SUBSEQUENCE
}

/**
 * Suggests a journal date for a fuzzy query such as "next sa" or "dec 10".
 */
export function suggestJournalDate(
  query: string,
  now: Date = new Date()
): JournalDateSuggestion | null {
  // given a query string, suggest a journal date
  // if the query is empty or, starts with "t" AND matches today
  //   -> suggest today's date
  // if the query starts with "y" AND matches "yesterday"
  //   -> suggest yesterday's date
  // if the query starts with "l" AND matches last
  //   -> suggest last week's date
  // if the query starts with "n" AND matches "next"
  //   -> suggest next week's date
  // if the query starts with the first letter of a month and matches the month name
  //   -> if the trailing part matches a number
  //      -> suggest the date of the month
  //      -> otherwise, suggest the current day of the month
  // otherwise, return null
  query = normalizeQuery(query)

  if (query === '' || fuzzyMatch('today', query, true)) {
    return { dateString: dayKey(now), alias: 'Today' }
  }

  if (fuzzyMatch('tomorrow', query, true)) {
    return { dateString: dayKey(addDays(now, 1)), alias: 'Tomorrow' }
  }

  if (fuzzyMatch('yesterday', query, true)) {
    return { dateString: dayKey(addDays(now, -1)), alias: 'Yesterday' }
  }

  // next week dates, sunday first (dayjs startOf week)
  const nextWeekDates = Array.from({ length: 7 }, (_, index) =>
    addDays(startOfWeek(addDays(now, 7)), index)
  ).map(date => ({
    dateString: dayKey(date),
    alias: `Next ${weekDayNames[date.getDay()]}`,
  }))

  const lastWeekDates = Array.from({ length: 7 }, (_, index) =>
    addDays(startOfWeek(addDays(now, -7)), index)
  ).map(date => ({
    dateString: dayKey(date),
    alias: `Last ${weekDayNames[date.getDay()]}`,
  }))

  let bestMatch: JournalDateSuggestion | null = null
  let bestScore = MATCH_NONE
  for (const date of [...nextWeekDates, ...lastWeekDates]) {
    const score = matchScore(date.alias, query)
    if (score > bestScore) {
      bestScore = score
      bestMatch = date
    }
  }

  // month names can beat a loose weekday match: "no" is closer to "november"
  // than to the n...o inside "next monday"
  const regex = new RegExp(`^([a-z]+)(\\d*)$`, 'i')
  const matched = query.match(regex)

  if (matched) {
    const [, letters, numbers] = matched

    for (const [monthIndex, month] of monthNames.entries()) {
      const score = matchScore(month, letters)
      if (score <= bestScore) {
        continue
      }

      const days = daysInMonth(now.getFullYear(), monthIndex)
      const fallbackDay = Math.min(now.getDate(), days)
      const parsedDay = numbers ? parseInt(numbers) : fallbackDay
      const day =
        parsedDay < 1 || parsedDay > days ? fallbackDay : parsedDay

      bestScore = score
      bestMatch = {
        dateString: dayKey(new Date(now.getFullYear(), monthIndex, day)),
      }
    }
  }

  return bestMatch
}
