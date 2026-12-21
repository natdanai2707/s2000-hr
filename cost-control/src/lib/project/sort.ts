// เรียงรายการโครงการ: มูลค่างาน, เลข V (เช่น (V113) → 113), เลขที่งาน (A6912-02 → 6912 แล้ว 2), วันที่เริ่มงาน

export type SortKey = 'recent' | 'value' | 'v' | 'job' | 'start'
export type SortDir = 'asc' | 'desc'

export const SORTS: { key: SortKey; label: string; defaultDir: SortDir }[] = [
  { key: 'recent', label: 'ล่าสุด', defaultDir: 'desc' },
  { key: 'value', label: 'มูลค่างาน', defaultDir: 'desc' },
  { key: 'v', label: 'เลข V / S / Q', defaultDir: 'desc' },
  { key: 'job', label: 'เลขที่งาน', defaultDir: 'desc' },
  { key: 'start', label: 'วันที่เริ่ม', defaultDir: 'desc' },
]

export function parseSort(sort?: string, dir?: string): { key: SortKey; dir: SortDir } {
  const s = SORTS.find(x => x.key === sort) ?? SORTS[0]
  return { key: s.key, dir: dir === 'asc' || dir === 'desc' ? dir : s.defaultDir }
}

/** เลข V หรือ S จากรหัสงานก่อน แล้วค่อยดูจากชื่องาน เช่น "A6912-02 (V113)" → 113, "A6812-02 (S079)" → 79 */
export function vNumber(code: string, name = ''): number | null {
  for (const text of [code, name]) {
    const m = /\(\s*[VSQ]\s*-?\s*(\d+)\s*\)/i.exec(text)
    if (m) return Number(m[1])
  }
  const bare = /(?:^|[^A-Z0-9])[VSQ]\s*-?\s*(\d+)\b/i.exec(code)
  return bare ? Number(bare[1]) : null
}

/** เลขที่งานจากรหัส เช่น "A6912-02 (V113)" → [6912, 2] */
export function jobNumber(code: string): [number, number] | null {
  const m = /^\s*[A-Z]+\s*-?\s*(\d+)(?:\s*-\s*(\d+))?/i.exec(code)
  if (!m) return null
  return [Number(m[1]), m[2] ? Number(m[2]) : 0]
}

export type SortableProject = {
  code: string
  name: string
  contract_value: number | string | null
  start_date: string | null
  created_at?: string | null
}

type Key = (number | string)[] | null

function keyOf(p: SortableProject, key: SortKey): Key {
  switch (key) {
    case 'value': {
      const n = Number(p.contract_value)
      return Number.isFinite(n) ? [n] : null
    }
    case 'v': {
      const v = vNumber(p.code, p.name)
      return v == null ? null : [v]
    }
    case 'job':
      return jobNumber(p.code)
    case 'start':
      return p.start_date ? [p.start_date] : null
    default:
      return p.created_at ? [p.created_at] : null
  }
}

function compareKeys(a: (number | string)[], b: (number | string)[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0
    const y = b[i] ?? 0
    if (x < y) return -1
    if (x > y) return 1
  }
  return 0
}

/** เรียงโดยไม่แก้อาร์เรย์เดิม รายการที่ไม่มีค่าให้อยู่ท้ายเสมอ ค่าเท่ากันเรียงตามรหัสงาน */
export function sortProjects<T extends SortableProject>(rows: T[], key: SortKey, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1
  return rows
    .map(p => ({ p, k: keyOf(p, key) }))
    .sort((a, b) => {
      if (a.k == null || b.k == null) {
        if (a.k == null && b.k == null) return a.p.code.localeCompare(b.p.code)
        return a.k == null ? 1 : -1
      }
      return sign * compareKeys(a.k, b.k) || a.p.code.localeCompare(b.p.code)
    })
    .map(x => x.p)
}
