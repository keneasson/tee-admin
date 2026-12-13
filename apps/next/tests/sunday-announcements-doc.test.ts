import { describe, it, expect } from 'vitest'
import {
  buildSundayDoc,
  comingSunday,
  isSunday,
  OPENING_LINE,
  sundayDocHtml,
  sundayDocTitle,
  VISITORS_PLACEHOLDER,
  type SundayDocInput,
  type SundayDocProgramItem,
} from '@/utils/announcements/sunday-doc'
import { cleanFolderName, defaultFolderName, torontoHour, torontoToday } from '@/utils/announcements/settings'

/** The Sunday announcements doc (#376). Placeholder names only. */

const SUN = '2026-12-06'
const WED = '2026-12-09'
const NEXT = '2026-12-13'

const TIMES: SundayDocInput['serviceTimes'] = {
  sundaySchool: { label: 'Sunday School', displayTime: '9:30am' },
  memorial: { label: 'Memorial Service', displayTime: '11:00am' },
  bibleClass: { label: 'Bible Class', displayTime: '7:30pm' },
}

const ss = (date: string, o: Partial<SundayDocProgramItem> = {}): SundayDocProgramItem => ({
  Key: 'sundaySchool',
  occurrenceDate: date,
  Refreshments: 'Family A',
  ...o,
})
const mem = (date: string, o: Partial<SundayDocProgramItem> = {}): SundayDocProgramItem => ({
  Key: 'memorial',
  occurrenceDate: date,
  Preside: 'Presider A',
  Exhort: 'Exhorter A',
  Organist: 'Organist A',
  Steward: 'Steward A',
  Doorkeeper: 'Doorkeeper A',
  Collection: 'Charity A',
  ...o,
})
const bc = (date: string, o: Partial<SundayDocProgramItem> = {}): SundayDocProgramItem => ({
  Key: 'bibleClass',
  occurrenceDate: date,
  Presider: 'Presider B',
  Speaker: 'Leader B',
  Topic: 'Topic B',
  ...o,
})

const build = (program: SundayDocProgramItem[] | null, notices: SundayDocInput['notices'] = []) =>
  buildSundayDoc({ sunday: SUN, program, serviceTimes: TIMES, notices, noServiceMessage: 'No in-person services' })

/** "**bold**" / "text" / "" per paragraph, for readable assertions. */
const render = (program: SundayDocProgramItem[] | null, notices: SundayDocInput['notices'] = []) =>
  build(program, notices).paragraphs.map((p) => (p.style === 'bold' ? `**${p.text}**` : p.text))

const WEEK = [ss(SUN), mem(SUN), bc(WED), ss(NEXT, { Refreshments: 'Family B' }), mem(NEXT, { Collection: '', Lunch: 'Potluck lunch at the hall' })]

describe('title and dates', () => {
  it('names the doc for its Sunday, short month, Sept as the editors write it', () => {
    expect(sundayDocTitle('2026-12-13')).toBe('Announcements, Dec 13, 2026')
    expect(sundayDocTitle('2026-09-27')).toBe('Announcements, Sept 27, 2026')
    expect(sundayDocTitle('2027-01-03')).toBe('Announcements, Jan 3, 2027')
  })

  it('the coming Sunday is today on a Sunday, else the next one', () => {
    expect(comingSunday('2026-12-06')).toBe('2026-12-06')
    expect(comingSunday('2026-12-05')).toBe('2026-12-06')
    expect(comingSunday('2026-12-07')).toBe('2026-12-13')
    expect(isSunday('2026-12-13')).toBe(true)
    expect(isSunday('2026-12-12')).toBe(false)
  })

  it('refuses a day that is not a Sunday', () => {
    expect(() => buildSundayDoc({ sunday: '2026-12-07', program: [], serviceTimes: TIMES, notices: [], noServiceMessage: 'x' })).toThrow()
  })
})

describe('a normal week', () => {
  it('lays out this Sunday, Wednesday and next Sunday like the hand-made docs', () => {
    expect(render(WEEK)).toEqual([
      VISITORS_PLACEHOLDER,
      '',
      OPENING_LINE,
      '',
      '**Sunday, December 6, 2026**',
      'Sunday School at 9:30am',
      'Refreshments provided by: Family A',
      '',
      '**Memorial Service at 11:00am**',
      'Presiding: Presider A',
      'Exhorting: Exhorter A',
      'Organist: Organist A',
      'Steward: Steward A',
      'Doorkeeper: Doorkeeper A',
      'Second Collection is for Charity A',
      '',
      '**Wednesday, December 9, 2026**',
      'Bible Class at 7:30pm',
      'Presiding: Presider B',
      'Leader: Leader B',
      'Topic B',
      '',
      '**Sunday, December 13, 2026**',
      'Sunday School at 9:30am',
      'Refreshments provided by: Family B',
      '',
      '**Memorial Service at 11:00am**',
      'Presiding: Presider A',
      'Exhorting: Exhorter A',
      'Organist: Organist A',
      'Steward: Steward A',
      'Doorkeeper: Doorkeeper A',
      'Potluck lunch at the hall',
    ])
    expect(build(WEEK).title).toBe('Announcements, Dec 6, 2026')
  })

  it('leaves out rows from other weeks', () => {
    const out = render([...WEEK, mem('2026-12-20'), bc('2026-12-16')])
    expect(out.join('\n')).not.toContain('December 20')
    expect(out.join('\n')).not.toContain('December 16')
  })

  it('a presider with no exhorter yet shows "--", as the newsletter does', () => {
    expect(render([mem(SUN, { Exhort: '' })])).toContain('Exhorting: --')
  })

  it('no time configured: just the label', () => {
    const out = buildSundayDoc({
      sunday: SUN,
      program: [bc(WED)],
      serviceTimes: { ...TIMES, bibleClass: { label: 'Bible Class', displayTime: '' } },
      notices: [],
      noServiceMessage: 'x',
    }).paragraphs.map((p) => p.text)
    expect(out).toContain('Bible Class')
  })
})

describe('weeks that differ', () => {
  it('no Sunday School (no refreshments)', () => {
    const out = render([ss(SUN, { Refreshments: '' }), mem(SUN)])
    expect(out).toContain('No Sunday School this week')
    expect(out.join('\n')).not.toContain('Refreshments provided by')
  })

  it('no memorial service: the newsletter message, then the explanation', () => {
    const out = render([mem(SUN, { Preside: '', Exhort: '', Activities: 'Joint service at another hall' })])
    expect(out).toContain('**No in-person services**')
    expect(out).toContain('Joint service at another hall')
    expect(out.join('\n')).not.toContain('Presiding')
  })

  it('no Bible Class (no speaker)', () => {
    const out = render([bc(WED, { Speaker: '' })])
    expect(out).toContain('No Bible Class this week')
    expect(out.join('\n')).not.toContain('Leader:')
  })

  it('an override message wins, and a forced-on service shows', () => {
    expect(render([bc(WED, { overrideStatus: 'cancelled', overrideMessage: 'Semi-annual Business Meeting' })])).toContain(
      'Semi-annual Business Meeting'
    )
    expect(render([ss(SUN, { overrideStatus: 'cancelled', overrideMessage: 'Sunday School picnic instead' })])).toContain(
      'Sunday School picnic instead'
    )
    expect(render([mem(SUN, { overrideStatus: 'cancelled', overrideMessage: 'Service at the camp' })])).toContain(
      '**Service at the camp**'
    )
    expect(render([ss(SUN, { Refreshments: '', overrideStatus: 'active' })])).toContain('Sunday School at 9:30am')
  })

  it('a joint Bible Class names the host and where to come', () => {
    const out = render([bc(WED, { Host: 'Example Host Ecclesia', InPerson: 'Yes', MetaData: 'Special study day' })])
    expect(out).toContain('Joint Bible Class with Example Host Ecclesia at 7:30pm')
    expect(out).toContain('Special study day')
    expect(out).toContain('In person at Example Host Ecclesia, and on Zoom')
  })
})

describe('notices and ecclesias without a schedule', () => {
  it('each notice is a bold title, its lines, then a blank line; nothing trails', () => {
    const out = render(WEEK, [
      { title: 'Election Notice', text: 'Line one.\nLine two.' },
      { title: 'Youth day', text: 'Saturday, December 12, 2026, Example Hall' },
    ])
    expect(out.slice(-8)).toEqual([
      'Potluck lunch at the hall',
      '',
      '**Election Notice**',
      'Line one.',
      'Line two.',
      '',
      '**Youth day**',
      'Saturday, December 12, 2026, Example Hall',
    ])
    expect(build(WEEK, [{ title: 'A' }]).paragraphs.at(-1)).toEqual({ style: 'bold', text: 'A' })
  })

  it('opens with a visitors reminder for the editor to fill in or delete', () => {
    expect(render(WEEK).slice(0, 3)).toEqual([VISITORS_PLACEHOLDER, '', OPENING_LINE])
    expect(VISITORS_PLACEHOLDER).toMatch(/^We welcome \[.*delete.*\]\.$/)
  })

  it('no synced schedule: only the opening line and the notices', () => {
    expect(render(null, [{ title: 'Notice', text: 'Text' }])).toEqual([VISITORS_PLACEHOLDER, '', OPENING_LINE, '', '**Notice**', 'Text'])
    expect(render(null)).toEqual([VISITORS_PLACEHOLDER, '', OPENING_LINE])
  })
})

describe('settings helpers', () => {
  it('Toronto East defaults to "TEE announcements"', () => {
    expect(defaultFolderName('Toronto East Ecclesia')).toBe('TEE announcements')
    expect(defaultFolderName('Example Ecclesia')).toBe('Announcements')
  })

  it('folder names: one line, not empty', () => {
    expect(cleanFolderName('  TEE announcements ')).toBe('TEE announcements')
    expect(cleanFolderName('a\nb')).toBe('a b')
    expect(cleanFolderName('   ')).toBeNull()
    expect(cleanFolderName(42)).toBeNull()
  })

  it('Toronto date and hour, across daylight time', () => {
    // 10:00 UTC is 6am in July (EDT) and 5am in January (EST).
    expect(torontoHour(new Date('2026-07-05T10:00:00Z'))).toBe(6)
    expect(torontoHour(new Date('2026-01-04T10:00:00Z'))).toBe(5)
    expect(torontoHour(new Date('2026-01-04T11:00:00Z'))).toBe(6)
    expect(torontoToday(new Date('2026-12-07T03:00:00Z'))).toBe('2026-12-06')
  })
})

describe('the doc as HTML for Drive', () => {
  it('one paragraph per line, bold kept, blanks kept, text escaped', () => {
    const html = sundayDocHtml({
      title: 'Announcements, Dec 13, 2026',
      sunday: '2026-12-13',
      paragraphs: [
        { style: 'bold', text: 'Sunday, December 13, 2026' },
        { style: 'normal', text: 'Fish & <chips>' },
        { style: 'blank', text: '' },
      ],
    })
    expect(html).toContain('<p><b>Sunday, December 13, 2026</b></p><p>Fish &amp; &lt;chips&gt;</p><p><br></p>')
    expect(html).toContain('<title>Announcements, Dec 13, 2026</title>')
    expect(html).not.toContain('<chips>')
  })
})
