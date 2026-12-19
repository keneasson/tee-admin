'use client'

/**
 * Date & Time panel (owner sketch, 2026-12-19): Starts and Ends rows (date +
 * time side by side), one always-visible timezone. Changes apply as they are
 * made. A date with no time leaves the time blank. Reminders / program data on
 * the block are left untouched.
 */
import { useEffect, useRef, useState } from 'react'
import { YStack, XStack, Text } from '@my/ui'
import type { TimeBlock } from '@my/app/types/post'
import { DEFAULT_TIMEZONE, TIMEZONE_OPTIONS } from '@my/app/utils/timezone'
import {
  applyFields,
  fieldsFromBlock,
  prefillFromWords,
  timezoneLabel,
  type TimeFields,
} from '@my/app/features/post-editor/resolvers/time-panel-model'
import type { PanelProps } from './types'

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

export function DateTimePanel({ block, onChange, words }: PanelProps<TimeBlock>) {
  const tz = block.timezone || DEFAULT_TIMEZONE
  const [fields, setFields] = useState<TimeFields>(() =>
    block.startsAt ? fieldsFromBlock(block, tz) : prefillFromWords(block.text ?? words)
  )
  const latest = useRef(block)
  latest.current = block

  // Words fill a block that has no date yet: write the prefill through once.
  useEffect(() => {
    if (!block.startsAt && (fields.startDate || fields.endDate)) {
      onChange(applyFields(block, fields, tz))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const update = (patch: Partial<TimeFields>) => {
    const next = { ...fields, ...patch }
    setFields(next)
    onChange(applyFields(latest.current, next, tz))
  }
  const setTz = (zone: string) => onChange(applyFields(latest.current, fields, zone))

  const row = (label: string, dateKey: 'startDate' | 'endDate', timeKey: 'startTime' | 'endTime') => (
    <YStack gap="$1">
      <Text fontSize="$2" fontWeight="600" color="$color11">
        {label}
      </Text>
      <XStack gap="$2">
        <input
          type="date"
          aria-label={`${label} date`}
          style={{ ...nativeField, flex: 1.4 }}
          value={fields[dateKey]}
          onChange={(e) => update({ [dateKey]: e.target.value })}
        />
        <input
          type="time"
          aria-label={`${label} time`}
          style={{ ...nativeField, flex: 1 }}
          value={fields[timeKey]}
          onChange={(e) => update({ [timeKey]: e.target.value })}
        />
      </XStack>
    </YStack>
  )

  return (
    <YStack gap="$3">
      {row('Starts', 'startDate', 'startTime')}
      {row('Ends', 'endDate', 'endTime')}
      <YStack gap="$1">
        <Text fontSize="$2" fontWeight="600" color="$color11">
          Timezone
        </Text>
        <select
          aria-label="Timezone"
          style={nativeField}
          value={tz}
          onChange={(e) => setTz(e.target.value)}
        >
          {TIMEZONE_OPTIONS.map((opt: { value: string }) => (
            <option key={opt.value} value={opt.value}>
              {timezoneLabel(opt.value)}
            </option>
          ))}
        </select>
      </YStack>
    </YStack>
  )
}
