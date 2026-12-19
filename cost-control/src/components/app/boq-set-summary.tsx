import { formatBaht } from '@/lib/format'

export interface BoqSetRow {
  set: string
  items: number
  cost: number
  sell: number
  // ต้นทุนที่ใช้ไปแล้ว (จริง + ผูกพัน) มีเฉพาะ BOQ ที่ยืนยันแล้ว
  used?: number
}

// สรุปยอดแยกตามชุด BOQ (ชุดหลัก + งานเพิ่ม) แสดงเมื่อโครงการมีมากกว่าหนึ่งชุด
export function BoqSetSummary({ rows }: { rows: BoqSetRow[] }) {
  if (rows.length < 2) return null
  const total = rows.reduce((a, r) => ({ items: a.items + r.items, cost: a.cost + r.cost, sell: a.sell + r.sell, used: a.used + (r.used ?? 0) }), { items: 0, cost: 0, sell: 0, used: 0 })
  const hasUsed = rows.some(r => r.used !== undefined)
  return (
    <section className="rounded-xl border border-border bg-card">
      <h3 className="border-b border-border px-4 py-2.5 font-semibold">BOQ {rows.length} ชุดในงานนี้</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="px-4 py-2 font-medium">ชุด</th>
              <th className="px-2 py-2 text-right font-medium">รายการ</th>
              <th className="px-2 py-2 text-right font-medium">งบต้นทุน</th>
              {hasUsed && <th className="px-2 py-2 text-right font-medium">ใช้ไป</th>}
              <th className="px-4 py-2 text-right font-medium">ราคาขาย</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {rows.map(r => (
              <tr key={r.set} className="border-t border-border">
                <td className="px-4 py-2 font-medium">{r.set}</td>
                <td className="px-2 py-2 text-right">{r.items}</td>
                <td className="px-2 py-2 text-right">{formatBaht(r.cost)}</td>
                {hasUsed && <td className="px-2 py-2 text-right">{formatBaht(r.used ?? 0)}</td>}
                <td className="px-4 py-2 text-right">{formatBaht(r.sell)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-border font-bold">
              <td className="px-4 py-2">รวมทุกชุด</td>
              <td className="px-2 py-2 text-right">{total.items}</td>
              <td className="px-2 py-2 text-right">{formatBaht(total.cost)}</td>
              {hasUsed && <td className="px-2 py-2 text-right">{formatBaht(total.used)}</td>}
              <td className="px-4 py-2 text-right">{formatBaht(total.sell)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  )
}
