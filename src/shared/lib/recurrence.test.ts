import {
  isStepPeriod,
  monthlyEquivalentCents,
  monthlyEquivalentExact,
  stepDatesBetween,
  weekdayName,
  weekdayPlural,
  weeklyDatesInMonth,
  weeklyRhythmText,
  yearlyEquivalentCents,
} from './recurrence'

describe('monthly and yearly equivalents', () => {
  it('weekly counts 52 / 12 charges per month, rounded to the cent', () => {
    expect(monthlyEquivalentCents(10_000_00, 'weekly')).toBe(4_333_333) // 10.000 x 52 / 12 = 43.333,33
    expect(monthlyEquivalentCents(1, 'weekly')).toBe(4) // 4,33 cents
    expect(monthlyEquivalentExact(12_00, 'weekly')).toBeCloseTo(52_00, 10) //  a week =  a month
  })

  it('keeps the existing frequencies exactly as they were', () => {
    expect(monthlyEquivalentCents(30_000_00, 'monthly')).toBe(30_000_00)
    expect(monthlyEquivalentCents(10_000_00, 'bimonthly')).toBe(5_000_00)
    expect(monthlyEquivalentCents(95_000_00, 'yearly')).toBe(7_916_67)
  })

  it('weekly is 52 charges a year', () => {
    expect(yearlyEquivalentCents(10_000_00, 'weekly')).toBe(520_000_00)
    expect(yearlyEquivalentCents(10_000_00, 'monthly')).toBe(120_000_00)
    expect(yearlyEquivalentCents(10_000_00, 'yearly')).toBe(10_000_00)
  })

  it('only weekly repeats every N days', () => {
    expect(isStepPeriod('weekly')).toBe(true)
    expect(isStepPeriod('monthly')).toBe(false)
    expect(isStepPeriod('bimonthly')).toBe(false)
    expect(isStepPeriod('yearly')).toBe(false)
  })
})

describe('weekly dates', () => {
  it('a month holds 4 or 5 dates of the series, whichever date of the series is the anchor', () => {
    // 2027-01-04 is a Monday: January 2027 has Mondays on 4, 11, 18 and 25.
    expect(weeklyDatesInMonth('2027-01-04', '2027-01-15')).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'])
    // Anchor weeks before the month, and after it.
    expect(weeklyDatesInMonth('2026-11-02', '2027-01-15')).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'])
    expect(weeklyDatesInMonth('2027-03-29', '2027-01-15')).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'])
    // A month with five Mondays.
    expect(weeklyDatesInMonth('2027-01-04', '2027-02-01')).toHaveLength(4)
    expect(weeklyDatesInMonth('2027-03-01', '2027-03-10')).toHaveLength(5)
    expect(weeklyDatesInMonth('2027-03-01', '2027-03-10').at(-1)).toBe('2027-03-29')
  })

  it('crosses months, years and the leap day without drifting', () => {
    expect(stepDatesBetween('2026-12-28', 'weekly', '2026-12-28', '2027-01-20')).toEqual([
      '2026-12-28',
      '2027-01-04',
      '2027-01-11',
      '2027-01-18',
    ])
    expect(stepDatesBetween('2028-02-22', 'weekly', '2028-02-22', '2028-03-08')).toEqual(['2028-02-22', '2028-02-29', '2028-03-07'])
    // 104 weeks later it is still the same weekday.
    const [far] = stepDatesBetween('2027-01-31', 'weekly', '2029-01-22', '2029-01-28')
    expect(far).toBe('2029-01-28') // 2027-01-31 + 728 days
    expect(weekdayName('2027-01-31')).toBe(weekdayName(far as string))
  })

  it('returns nothing for an empty range or a calendar-month frequency', () => {
    expect(stepDatesBetween('2027-01-04', 'weekly', '2027-01-10', '2027-01-05')).toEqual([])
    expect(stepDatesBetween('2027-01-04', 'weekly', '2027-01-05', '2027-01-10')).toEqual([])
    expect(stepDatesBetween('2027-01-04', 'monthly', '2027-01-01', '2027-03-01')).toEqual([])
  })
})

describe('weekday text', () => {
  it('names the weekday of a date, plural for the rhythm', () => {
    expect(weekdayName('2027-01-04')).toBe('lunes')
    expect(weekdayName('2027-01-09')).toBe('sábado')
    expect(weekdayName('2027-01-10')).toBe('domingo')
    expect(weekdayPlural('2027-01-06')).toBe('miércoles')
    expect(weekdayPlural('2027-01-09')).toBe('sábados')
    expect(weeklyRhythmText('2027-01-04')).toBe('Todos los lunes')
    expect(weeklyRhythmText('2027-01-10')).toBe('Todos los domingos')
  })
})
