// BOQ หลายชุดในงานเดียว (งานเพิ่มใน job เดิม) เก็บชื่อชุดไว้หน้าชื่อหมวด เช่น "[งานเพิ่ม 1] งานหลังคา"
// ไม่ต้องเพิ่มคอลัมน์ในฐานข้อมูล และชื่อชุดติดไปกับหมวดเมื่อเปิดร่างแก้ BOQ รอบถัดไป

export const MAIN_SET = 'BOQ หลัก'
const SET_RE = /^\[([^\]]{1,60})\]\s*/

export function splitSetName(sectionName: string): { set: string; name: string } {
  const m = SET_RE.exec(sectionName)
  return m ? { set: m[1].trim(), name: sectionName.slice(m[0].length) || m[1].trim() } : { set: MAIN_SET, name: sectionName }
}

export function withSet(setLabel: string | null | undefined, sectionName: string): string {
  const label = cleanSetLabel(setLabel)
  if (!label) return sectionName
  const { name } = splitSetName(sectionName)
  return `[${label}] ${name}`
}

export function cleanSetLabel(label: string | null | undefined): string {
  return (label ?? '').replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60)
}

/** ชื่อชุดที่มีอยู่แล้ว ตามลำดับหมวด ชุดหลักมาก่อนเสมอ */
export function setLabels(sectionNames: string[]): string[] {
  const out: string[] = []
  for (const n of sectionNames) {
    const s = splitSetName(n).set
    if (!out.includes(s)) out.push(s)
  }
  return out.sort((a, b) => (a === MAIN_SET ? -1 : b === MAIN_SET ? 1 : 0))
}

/** ชื่อชุดถัดไป เช่น มี "งานเพิ่ม 1" แล้ว ได้ "งานเพิ่ม 2" */
export function nextSetLabel(sectionNames: string[]): string {
  let max = 0
  for (const s of setLabels(sectionNames)) {
    const m = /^งานเพิ่ม\s*(\d+)$/.exec(s)
    max = Math.max(max, m ? Number(m[1]) : s === MAIN_SET ? 0 : 1)
  }
  return `งานเพิ่ม ${max + 1}`
}

export interface SetTotal<T> {
  set: string
  sections: number
  items: number
  totals: T
}

/** รวมยอดตามชุด: ส่งชื่อหมวดของแต่ละรายการและฟังก์ชันบวกยอด */
export function totalsBySet<I, T>(
  sections: { id: string; name: string }[],
  items: I[],
  sectionOf: (it: I) => string | null,
  zero: () => T,
  add: (acc: T, it: I) => T
): SetTotal<T>[] {
  const secSet = new Map(sections.map(s => [s.id, splitSetName(s.name).set]))
  const order = setLabels(sections.map(s => s.name))
  const map = new Map<string, SetTotal<T>>()
  const get = (set: string) => {
    if (!map.has(set)) map.set(set, { set, sections: 0, items: 0, totals: zero() })
    return map.get(set)!
  }
  for (const s of sections) get(secSet.get(s.id)!).sections++
  for (const it of items) {
    const sid = sectionOf(it)
    const e = get((sid && secSet.get(sid)) || MAIN_SET)
    e.items++
    e.totals = add(e.totals, it)
  }
  return [...map.values()].filter(e => e.items > 0).sort((a, b) => {
    const ia = order.indexOf(a.set)
    const ib = order.indexOf(b.set)
    return (ia < 0 ? 0 : ia) - (ib < 0 ? 0 : ib)
  })
}
