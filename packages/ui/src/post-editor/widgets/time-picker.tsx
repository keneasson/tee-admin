'use client'

/**
 * TimePicker — the progressive Date/Time widget for the document-canvas editor
 * (Consolidated CMS 2R-2). Minimal by default (a date + a time), progressive for
 * the rest — the time analogue of the Location resolver's "resolve first, disclose
 * details later" intention.
 *
 * THE DATES ARE THE DATA. `startsAt`/`endsAt` are what the lifecycle engine
 * sorts posts by and expires them on (`resolvePostNextDate`). A DESCRIBED time
 * has no `startsAt`, so it contributes no happening at all: the post cannot be
 * ordered by event date and never expires when the event ends — it falls back to
 * a flat window from publish, which is exactly the class of bug that made a
 * shower notice expire before the shower. So real dates are the default and the
 * free-text field is an explicit, warned escape hatch.
 *
 *   • Start and END are both first-class and always visible. Most posts are a
 *     single non-recurring date RANGE ("Sept 18–20"); hiding the end behind a
 *     disclosure made that unexpressible.
 *   • Times are OPTIONAL. Plenty of events simply run until they are done, so a
 *     date with no time is a first-class answer, not an incomplete one.
 *   • Timezone and reminders stay behind "More" — they have sensible defaults.
 *
 * Web-only (native date/time inputs); pure conversions are unit-tested in
 * {@link time-resolve.ts}.
 */

import { useState } from 'react'
import { YStack, XStack, Text, Input, Separator, TextArea } from 'tamagui'
import { Button } from '../../Button'
import { Check, Clock, CheckSquare, Square, ChevronDown, ChevronRight } from '@tamagui/lucide-icons'
import type { ReminderOffset, TimeBlock } from '@my/app/types/post'
import { DEFAULT_TIMEZONE, TIMEZONE_OPTIONS } from '@my/app/utils/timezone'
import { combineWall, utcToWallParts, wallTimeToUtc } from '@my/app/features/post-editor/resolvers/time-resolve'
import { formatLongDate, numberDateReadings, parseProgram, rewriteNumberDate } from '@my/app/features/post-editor/resolvers/phrase-parse'
import { timeBlockFromPhrase } from '@my/app/features/post-editor/tool-blocks'
import { formatTimeBlock } from '../../post-view/post-view-format'

export interface TimePickerProps {
  block: TimeBlock
  onChange: (next: TimeBlock) => void
}

const nativeField: React.CSSProperties = {
  height: 38,
  padding: '0 10px',
  fontSize: 14,
  color: 'var(--color12)',
  background: 'var(--background)',
  border: '1px solid var(--borderColor)',
  borderRadius: 8,
  width: '100%',
  boxSizing: 'border-box',
}

const REMINDERS: Array<{ value: ReminderOffset; label: string }> = [
  { value: 'eve-of', label: 'The Thursday before' },
  { value: 'week-before', label: 'A week earlier too' },
]

export function TimePicker(props: TimePickerProps) {
  return props.block.slots?.length ? <ProgramPicker {...props} /> : <SingleTimePicker {...props} />
}

/** "14:00" → "2:00pm" */
function clock(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${String(m).padStart(2, '0')}${h >= 12 ? 'pm' : 'am'}`
}

/**
 * A program (#398): the lines as the author typed them, and the slots read
 * from them, to check at a glance. Editing the lines re-reads the slots.
 */
function ProgramPicker({ block, onChange }: TimePickerProps) {
  const slots = block.slots ?? []
  const days = [...new Set(slots.map((s) => s.day).filter(Boolean))] as string[]
  const firstDay = days[0]
  const reread = (text: string, day = firstDay) => {
    const next = parseProgram(text, day)
    onChange({ ...block, text, slots: next ?? slots })
  }
  return (
    <YStack gap="$3">
      <YStack gap="$1">
        <Text fontSize="$1" fontWeight="600" color="$color10" textTransform="uppercase" letterSpacing={0.5}>
          Program
        </Text>
        <TextArea
          value={block.text ?? slots.map((s) => s.line).join('\n')}
          onChangeText={(t) => reread(t)}
          minHeight={Math.max(120, 30 * ((block.text ?? '').split('\n').length + 1))}
          aria-label="Program lines"
        />
      </YStack>
      <YStack gap="$1">
        {slots.map((s, i) => (
          <XStack key={i} gap="$2" alignItems="baseline">
            <Text fontSize="$3" fontWeight="600" color="$color12" width={64}>
              {clock(s.time)}
            </Text>
            <Text fontSize="$3" color="$color12" flex={1}>
              {s.what}
              {s.who ? <Text color="$color10">{` · ${s.who}`}</Text> : null}
            </Text>
          </XStack>
        ))}
      </YStack>
      {days.length <= 1 ? (
        <YStack gap="$1">
          <Text fontSize="$2" color="$color11">
            {firstDay ? `On ${formatLongDate(firstDay)}.` : 'Which day? Readers in other time zones get their own times once it has one.'}
          </Text>
          <Input
            value={firstDay ?? ''}
            placeholder="YYYY-MM-DD"
            onChangeText={(d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) || d === '' ? reread(block.text ?? '', d || undefined) : null)}
            aria-label="Program date"
            {...({ type: 'date' } as object)}
          />
        </YStack>
      ) : (
        <Text fontSize="$2" color="$color11">
          {days.map(formatLongDate).join(' and ')}.
        </Text>
      )}
    </YStack>
  )
}

function SingleTimePicker({ block, onChange }: TimePickerProps) {
  const tz = block.timezone || DEFAULT_TIMEZONE
  const [mode, setMode] = useState<'precise' | 'text'>(() =>
    block.display && !block.startsAt ? 'text' : 'precise'
  )
  const [showMore, setShowMore] = useState(false)

  const allDay = !!block.allDay
  const startWall = utcToWallParts(block.startsAt, tz)
  const endWall = utcToWallParts(block.endsAt, tz)
  // An all-day block is about days (#390): its stored midnight / 23:59 are never
  // shown as times.
  const start = allDay ? { ...startWall, time: '' } : startWall
  const end = allDay ? { ...endWall, time: '' } : endWall

  // No option to tick (#390): the times decide. A date with no time is about
  // the day(s); giving a time makes it a timed event.
  const setStart = (date: string, time: string) => {
    if (!date) {
      onChange({ ...block, startsAt: undefined })
      return
    }
    if (!time) {
      const last = endWall.date || date
      onChange({
        ...block,
        allDay: true,
        startsAt: wallTimeToUtc(`${date}T00:00`, tz),
        endsAt: wallTimeToUtc(`${last}T23:59`, tz),
        display: undefined,
      })
      return
    }
    onChange({ ...block, allDay: undefined, startsAt: wallTimeToUtc(combineWall(date, time), tz), display: undefined })
  }

  const setEnd = (date: string, time: string) => {
    if (!date) {
      onChange({ ...block, endsAt: allDay && startWall.date ? wallTimeToUtc(`${startWall.date}T23:59`, tz) : undefined })
      return
    }
    if (allDay && !time) {
      onChange({ ...block, endsAt: wallTimeToUtc(`${date}T23:59`, tz) })
      return
    }
    onChange({ ...block, endsAt: wallTimeToUtc(combineWall(date, time), tz) })
  }

  // "12-07-2026" can mean 12 July or December 7 (#219). We read it day first,
  // as Canada writes dates, offer both, and offer to write the chosen one out
  // in words. The author knows the event; nothing is forced.
  const readings = block.text ? numberDateReadings(block.text) : null
  const otherReading =
    readings && startWall.date === readings.dayFirst
      ? readings.monthFirst
      : readings && startWall.date === readings.monthFirst
        ? readings.dayFirst
        : null
  const switchToReading = (date: string) => {
    const sameDay = !endWall.date || endWall.date === startWall.date
    onChange({
      ...block,
      startsAt: wallTimeToUtc(`${date}T${allDay ? '00:00' : startWall.time || '00:00'}`, tz),
      endsAt: sameDay
        ? allDay
          ? wallTimeToUtc(`${date}T23:59`, tz)
          : endWall.time
            ? wallTimeToUtc(`${date}T${endWall.time}`, tz)
            : undefined
        : block.endsAt,
    })
  }

  const toggleReminder = (value: ReminderOffset) => {
    const current = block.remind ?? ['eve-of']
    const next = current.includes(value)
      ? current.filter((r) => r !== value)
      : [...current, value]
    onChange({ ...block, remind: next })
  }

  // The words can be edited at any time (above this panel). When they now name
  // a different date, offer to move the date to match. Not when the words are
  // an ambiguous number date the author has already settled (box below).
  const settledReading = !!readings && (startWall.date === readings.dayFirst || startWall.date === readings.monthFirst)
  const fromWords = block.text?.trim() && !settledReading ? timeBlockFromPhrase(block.text, tz) : null
  const wordsDiffer =
    !!fromWords?.startsAt &&
    (fromWords.startsAt !== block.startsAt ||
      (fromWords.endsAt ?? null) !== (block.endsAt ?? null) ||
      !!fromWords.allDay !== allDay)
  const wordsSummary = (() => {
    if (!wordsDiffer || !fromWords) return ''
    const { dateLine, timeLine } = formatTimeBlock({ ...fromWords, text: undefined })
    return [dateLine, timeLine].filter(Boolean).join(', ')
  })()

  return (
    <YStack gap="$3">
      {wordsDiffer && fromWords ? (
        <Button
          size="$2"
          chromeless
          justifyContent="flex-start"
          height="auto"
          paddingVertical="$2"
          borderWidth={1}
          borderColor="$borderColor"
          hoverStyle={{ backgroundColor: '$color4', borderColor: '$borderColorHover' }}
          onPress={() =>
            onChange({ ...block, startsAt: fromWords.startsAt, endsAt: fromWords.endsAt, allDay: fromWords.allDay })
          }
        >
          <Text fontSize="$3" color="$color12" flexShrink={1}>
            {`Match the date to your words: ${wordsSummary}`}
          </Text>
        </Button>
      ) : null}
      {block.text?.trim() && readings && otherReading ? (
        // A tagged phrase (#390): help settle what the words mean.
        <YStack gap="$1">
          {readings && otherReading ? (
            <YStack
              gap="$2"
              paddingVertical="$2"
              paddingHorizontal="$3"
              borderRadius="$3"
              backgroundColor="$color2"
              borderWidth={1}
              borderColor="$borderColor"
            >
              <Text fontSize="$2" color="$color11">
                {readings.raw} could be either date:
              </Text>
              <XStack gap="$2" flexWrap="wrap">
                {[readings.dayFirst, readings.monthFirst].map((d) => {
                  const chosen = d === startWall.date
                  return (
                    <Button
                      key={d}
                      size="$2"
                      chromeless
                      borderWidth={1}
                      borderColor={chosen ? '$color10' : '$borderColor'}
                      backgroundColor={chosen ? '$color4' : 'transparent'}
                      hoverStyle={{ backgroundColor: '$color4', borderColor: '$borderColorHover' }}
                      icon={chosen ? Check : undefined}
                      onPress={() => (chosen ? undefined : switchToReading(d))}
                    >
                      {formatLongDate(d)}
                    </Button>
                  )
                })}
              </XStack>
              <Button
                size="$2"
                chromeless
                justifyContent="flex-start"
                hoverStyle={{ backgroundColor: '$color4' }}
                onPress={() => onChange({ ...block, text: rewriteNumberDate(block.text ?? '', startWall.date) })}
              >
                {`Write it as “${formatLongDate(startWall.date)}” in the post`}
              </Button>
            </YStack>
          ) : null}
        </YStack>
      ) : (
        <XStack alignItems="center" gap="$2">
          <Clock size={14} />
          <Text fontSize="$4" fontWeight="700">
            When is it?
          </Text>
        </XStack>
      )}

      {mode === 'precise' ? (
        <YStack gap="$3">
          {/* START — date required, time optional. */}
          <YStack gap="$1">
            <Text fontSize="$2" fontWeight="600" color="$color11">
              Starts
            </Text>
            <XStack gap="$2">
              <input
                type="date"
                aria-label="Start date"
                style={{ ...nativeField, flex: 1.4 }}
                value={start.date}
                onChange={(e) => setStart(e.target.value, start.time)}
              />
              <input
                type="time"
                aria-label="Start time (optional)"
                style={{ ...nativeField, flex: 1 }}
                value={start.time}
                onChange={(e) => setStart(start.date, e.target.value)}
              />
            </XStack>
          </YStack>

          {/* END — first-class, not hidden. A multi-day range is the common case. */}
          <YStack gap="$1">
            <Text fontSize="$2" fontWeight="600" color="$color11">
              Ends
            </Text>
            <XStack gap="$2">
              <input
                type="date"
                aria-label="End date"
                style={{ ...nativeField, flex: 1.4 }}
                value={end.date}
                onChange={(e) => setEnd(e.target.value, end.time)}
              />
              <input
                type="time"
                aria-label="End time (optional)"
                style={{ ...nativeField, flex: 1 }}
                value={end.time}
                onChange={(e) => setEnd(end.date, e.target.value)}
              />
            </XStack>
          </YStack>

          <Text fontSize="$2" color="$color10">
            No time means all day.
          </Text>

          <Button
            size="$2"
            chromeless
            justifyContent="flex-start"
            onPress={() => {
              setMode('text')
              onChange({ ...block, startsAt: undefined, endsAt: undefined })
            }}
          >
            Can&apos;t pin a date? Describe it instead →
          </Button>
        </YStack>
      ) : (
        <YStack gap="$2">
          <Input
            value={block.display ?? ''}
            onChangeText={(t) => onChange({ ...block, display: t || undefined })}
            placeholder="e.g. 7:30pm every Wednesday"
          />
          {/* The cost of describing rather than dating, stated where it is paid. */}
          <Text fontSize="$2" color="$orange10">
            A described time can&apos;t be sorted with other posts, and won&apos;t
            clear itself once the event is over.
          </Text>
          <Button
            size="$2"
            chromeless
            justifyContent="flex-start"
            onPress={() => {
              setMode('precise')
              onChange({ ...block, display: undefined })
            }}
          >
            ← Use real dates
          </Button>
        </YStack>
      )}

      <Separator />

      <Button
        size="$2"
        chromeless
        justifyContent="flex-start"
        icon={showMore ? ChevronDown : ChevronRight}
        onPress={() => setShowMore((v) => !v)}
      >
        More (timezone, reminders)
      </Button>

      {showMore ? (
        <YStack gap="$3" paddingLeft="$2">
          <YStack gap="$1">
            <Text fontSize="$2" fontWeight="600" color="$color11">
              Timezone
            </Text>
            <select
              style={nativeField}
              value={tz}
              onChange={(e) => onChange({ ...block, timezone: e.target.value })}
            >
              {TIMEZONE_OPTIONS.map((opt: { value: string; label: string }) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </YStack>

          <YStack gap="$1">
            <Text fontSize="$2" fontWeight="600" color="$color11">
              Send a reminder
            </Text>
            {REMINDERS.map((r) => {
              const on = (block.remind ?? ['eve-of']).includes(r.value)
              return (
                <Button
                  key={r.value}
                  size="$2"
                  chromeless
                  justifyContent="flex-start"
                  icon={on ? CheckSquare : Square}
                  onPress={() => toggleReminder(r.value)}
                >
                  {r.label}
                </Button>
              )
            })}
          </YStack>
        </YStack>
      ) : null}
    </YStack>
  )
}
