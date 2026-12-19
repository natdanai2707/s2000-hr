import { describe, expect, it } from 'vitest'
import { jobNumber, parseSort, sortProjects, vNumber } from '@/lib/project/sort'

const p = (code: string, extra: Partial<{ name: string; contract_value: number | null; start_date: string | null; created_at: string }> = {}) => ({
  code,
  name: extra.name ?? 'งานทดสอบ',
  contract_value: extra.contract_value ?? 0,
  start_date: extra.start_date ?? null,
  created_at: extra.created_at ?? '2026-01-01',
})

describe('vNumber', () => {
  it('reads V from the code', () => {
    expect(vNumber('A6912-02 (V113)')).toBe(113)
    expect(vNumber('A6910-01 (V096)')).toBe(96)
    expect(vNumber('A6910-01(v100)')).toBe(100)
  })
  it('falls back to the name', () => {
    expect(vNumber('A6911-05', 'งานหลังคาโรงงาน (V107)')).toBe(107)
  })
  it('returns null when there is no V', () => {
    expect(vNumber('A6911-05', 'งานหลังคา')).toBeNull()
  })
})

describe('jobNumber', () => {
  it('reads the A number then the suffix', () => {
    expect(jobNumber('A6902-02')).toEqual([6902, 2])
    expect(jobNumber('A6912-08 (V113)')).toEqual([6912, 8])
    expect(jobNumber('A6911')).toEqual([6911, 0])
  })
  it('returns null for codes without a number', () => {
    expect(jobNumber('(V100)')).toBeNull()
  })
})

describe('sortProjects', () => {
  const rows = [
    p('A6910-06 (V101)', { contract_value: 500, start_date: '2026-03-01' }),
    p('A6912-02 (V113)', { contract_value: 100, start_date: null }),
    p('A6911-05', { name: 'งาน (V107)', contract_value: 900, start_date: '2026-05-01' }),
    p('A6910-01 (V096)', { contract_value: 300, start_date: '2026-01-15' }),
    p('A6912-10', { contract_value: 200, start_date: '2026-02-01' }),
  ]
  const codes = (xs: { code: string }[]) => xs.map(x => x.code)

  it('sorts by V number with missing values last', () => {
    expect(codes(sortProjects(rows, 'v', 'desc'))).toEqual(['A6912-02 (V113)', 'A6911-05', 'A6910-06 (V101)', 'A6910-01 (V096)', 'A6912-10'])
    expect(codes(sortProjects(rows, 'v', 'asc'))[4]).toBe('A6912-10')
  })
  it('sorts by job number then suffix', () => {
    expect(codes(sortProjects(rows, 'job', 'asc'))).toEqual(['A6910-01 (V096)', 'A6910-06 (V101)', 'A6911-05', 'A6912-02 (V113)', 'A6912-10'])
  })
  it('sorts by contract value', () => {
    expect(codes(sortProjects(rows, 'value', 'desc'))[0]).toBe('A6911-05')
  })
  it('sorts by start date with undated last', () => {
    expect(codes(sortProjects(rows, 'start', 'asc'))).toEqual(['A6910-01 (V096)', 'A6912-10', 'A6910-06 (V101)', 'A6911-05', 'A6912-02 (V113)'])
  })
  it('does not mutate the input', () => {
    const before = codes(rows)
    sortProjects(rows, 'job', 'asc')
    expect(codes(rows)).toEqual(before)
  })
})

describe('parseSort', () => {
  it('defaults and validates', () => {
    expect(parseSort()).toEqual({ key: 'recent', dir: 'desc' })
    expect(parseSort('job', 'asc')).toEqual({ key: 'job', dir: 'asc' })
    expect(parseSort('bogus', 'sideways')).toEqual({ key: 'recent', dir: 'desc' })
  })
})
