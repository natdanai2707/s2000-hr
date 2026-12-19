'use client'

import { useState } from 'react'
import Link from 'next/link'
import { listRevisionCandidates } from '@/actions/purchase-requests'
import type { DuplicatePurchase } from '@/lib/purchase/duplicates'
import { diffPurchase, summarizeDiff, type RevisionLine, type RevisionRow } from '@/lib/purchase/revision'
import { formatBaht, formatQty } from '@/lib/format'
import { formatThaiDate } from '@/lib/date'
import { cn } from '@/lib/utils'

// ทางเลือกเมื่อพบใบที่อาจซ้ำ: null = ยังไม่เลือก, 'new' = บันทึกเป็นใบใหม่ เก็บใบเดิมไว้, 'replace:<id>' = บันทึกแทนใบเดิม
export type DuplicateChoice = null | 'new' | `replace:${string}`

export function replacedId(choice: DuplicateChoice): string | null {
  return choice?.startsWith('replace:') ? choice.slice('replace:'.length) : null
}

const REASON_LABEL: Record<DuplicatePurchase['reason'], (d: DuplicatePurchase) => string> = {
  document_no: d => `เลขที่เอกสาร ${d.document_no ?? ''} ตรงกัน`,
  document_similar: d => (d.document_no ? `เลขที่เอกสารใกล้เคียง (${d.document_no})` : 'เลขที่เอกสารอยู่ในหมายเหตุของใบเดิม'),
  same_total: () => 'โครงการ ผู้ขาย และยอดเงินตรงกัน',
  same_items: () => 'โครงการ ผู้ขาย และรายการ BOQ ชุดเดียวกัน',
  manual: () => 'เลือกเองว่าเป็นใบเดิม',
}

const STATUS_STYLE: Record<RevisionRow['status'], { label: string; cls: string }> = {
  same: { label: 'เหมือนเดิม', cls: 'bg-muted text-muted-foreground' },
  changed: { label: 'แก้ไข', cls: 'bg-warning-bg text-warning-fg' },
  added: { label: 'เพิ่มมา', cls: 'bg-success-bg text-success-fg' },
  removed: { label: 'ถูกตัด', cls: 'bg-danger-bg text-danger-fg' },
}

function Qty({ v }: { v: { qty: number; unit: string | null } }) {
  return (
    <>
      {formatQty(v.qty)} {v.unit ?? ''}
    </>
  )
}

function DiffRow({ r }: { r: RevisionRow }) {
  const s = STATUS_STYLE[r.status]
  return (
    <li className={cn('rounded-md px-2.5 py-2', r.status === 'same' ? 'opacity-70' : 'bg-muted/40')}>
      <div className="flex items-start justify-between gap-2">
        <span className={cn('font-medium leading-snug', r.status === 'removed' && 'line-through decoration-1')}>{r.description}</span>
        <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold', s.cls)}>{s.label}</span>
      </div>
      <div className="mt-0.5 text-xs tabular text-muted-foreground">
        {r.status === 'changed' && r.old && r.new ? (
          <>
            {r.qtyChanged ? (
              <span className="text-foreground">
                จำนวน <Qty v={r.old} /> → <b><Qty v={r.new} /></b>
              </span>
            ) : (
              <Qty v={r.new} />
            )}
            {' · '}
            {r.priceChanged ? (
              <span className="text-foreground">
                ราคาต่อหน่วย {formatBaht(r.old.unit_price)} → <b>{formatBaht(r.new.unit_price)}</b>
              </span>
            ) : (
              <>ราคาต่อหน่วย {formatBaht(r.new.unit_price)}</>
            )}
          </>
        ) : (
          (() => {
            const v = r.new ?? r.old!
            return (
              <>
                <Qty v={v} /> × {formatBaht(v.unit_price)} = {formatBaht(v.qty * v.unit_price)}
              </>
            )
          })()
        )}
      </div>
    </li>
  )
}

export function DuplicatePanel({
  dupes,
  newLines,
  choice,
  onChoice,
}: {
  dupes: DuplicatePurchase[]
  newLines: RevisionLine[]
  choice: DuplicateChoice
  onChoice: (c: DuplicateChoice) => void
}) {
  const diffs = dupes.map(d => ({ d, diff: diffPurchase(d.items, newLines) }))
  const allIdentical = diffs.every(x => x.diff.identical)

  return (
    <div id="pr-duplicates" className="space-y-3 rounded-xl border-2 border-status-alert bg-danger-bg p-4 text-danger-fg">
      <div className="font-bold">
        {allIdentical ? `ใบซ้ำ พบรายการเดิม ${dupes.length} ใบ ที่ทุกรายการตรงกัน` : `อาจซ้ำหรือเป็นฉบับแก้ไข พบรายการเดิม ${dupes.length} ใบ`}
      </div>
      <ul className="space-y-3 text-sm">
        {diffs.map(({ d, diff }) => {
          const changedOnly = diff.rows.filter(r => r.status !== 'same')
          const delta = diff.newTotal - diff.oldTotal
          return (
            <li key={d.id} className="space-y-2 rounded-lg bg-card px-3 py-2.5 text-foreground">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link href={`/pr/${d.id}`} target="_blank" className="font-semibold text-primary underline">{d.pr_no}</Link>
                  {' · '}{d.project_code}{d.supplier_name ? ` · ${d.supplier_name}` : ''}
                  <div className="text-xs text-muted-foreground">
                    {REASON_LABEL[d.reason](d)}
                    {` · บันทึกเมื่อ ${formatThaiDate(d.created_at)}`}
                  </div>
                </div>
                <span className={cn('shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold', diff.identical ? 'bg-danger-bg text-danger-fg' : 'bg-warning-bg text-warning-fg')}>
                  {diff.identical ? 'ใบซ้ำทั้งใบ' : 'ฉบับแก้ไข'}
                </span>
              </div>

              <div className="text-sm">
                <span className="font-semibold">{summarizeDiff(diff)}</span>
                <span className="tabular text-muted-foreground">
                  {' · '}ยอดเดิม {formatBaht(diff.oldTotal)} → ใบนี้ {formatBaht(diff.newTotal)}
                  {Math.abs(delta) >= 0.005 && (
                    <b className={delta > 0 ? 'text-danger-fg' : 'text-success-fg'}> ({delta > 0 ? '+' : ''}{formatBaht(delta)})</b>
                  )}
                </span>
              </div>

              {changedOnly.length > 0 && (
                <ul className="space-y-1.5">
                  {changedOnly.map((r, i) => <DiffRow key={`${r.boq_item_id}-${i}`} r={r} />)}
                </ul>
              )}
              {diff.counts.same > 0 && !diff.identical && (
                <details className="text-xs">
                  <summary className="cursor-pointer text-muted-foreground">รายการที่เหมือนเดิม {diff.counts.same} รายการ</summary>
                  <ul className="mt-1.5 space-y-1.5">
                    {diff.rows.filter(r => r.status === 'same').map((r, i) => <DiffRow key={`${r.boq_item_id}-s${i}`} r={r} />)}
                  </ul>
                </details>
              )}

              {d.replace && !diff.identical ? (
                <label className="flex min-h-12 items-start gap-3 rounded-lg border border-border px-3 py-2">
                  <input
                    type="radio"
                    name="dup-choice"
                    className="mt-1 size-5 accent-primary"
                    checked={choice === `replace:${d.id}`}
                    onChange={() => onChoice(`replace:${d.id}`)}
                  />
                  <span>
                    <span className="font-medium">บันทึกแทน {d.pr_no}</span>
                    <span className="block text-xs text-muted-foreground">
                      {d.replace === 'void' ? 'ยกเลิกใบเดิมพร้อมถอนต้นทุนที่บันทึกไว้ แล้วบันทึกใบนี้แทน' : 'ยกเลิกใบเดิมที่ยังไม่อนุมัติ แล้วบันทึกใบนี้แทน'}
                    </span>
                  </span>
                </label>
              ) : (
                !diff.identical && d.replace_block && <p className="text-xs text-muted-foreground">บันทึกแทนใบนี้ไม่ได้: {d.replace_block}</p>
              )}
            </li>
          )
        })}
      </ul>
      <label className="flex min-h-12 items-start gap-3 rounded-lg bg-card px-3 py-2 text-foreground">
        <input type="radio" name="dup-choice" className="mt-1 size-5 accent-primary" checked={choice === 'new'} onChange={() => onChoice('new')} />
        <span>
          <span className="font-medium">ตรวจแล้ว ไม่ใช่รายการเดียวกัน บันทึกเป็นใบใหม่</span>
          <span className="block text-xs text-muted-foreground">ใบเดิมยังอยู่ ต้นทุนนับทั้งสองใบ</span>
        </span>
      </label>
    </div>
  )
}

// ระบบจับคู่ใบเดิมเองไม่ได้ (เช่นเลขเอกสารและผู้ขายบันทึกไว้คนละแบบ) ให้ผู้ใช้เลือกใบเดิมเองเพื่อเทียบและบันทึกแทน
export function RevisionPicker({
  projectId,
  supplierName,
  excludeIds,
  onPick,
}: {
  projectId: string
  supplierName: string | null
  excludeIds: string[]
  onPick: (d: DuplicatePurchase) => void
}) {
  const [state, setState] = useState<{ loading: boolean; list: DuplicatePurchase[] | null; error: string | null; for: string }>({ loading: false, list: null, error: null, for: '' })

  async function load() {
    if (state.loading || (state.list && state.for === projectId)) return
    setState({ loading: true, list: null, error: null, for: projectId })
    const res = await listRevisionCandidates({ project_id: projectId, supplier_name: supplierName })
    setState({ loading: false, list: res.ok ? res.data : [], error: res.ok ? null : res.error, for: projectId })
  }

  const list = (state.for === projectId ? state.list : null)?.filter(d => !excludeIds.includes(d.id)) ?? null

  return (
    <details className="rounded-lg border border-border bg-card text-sm" onToggle={e => (e.currentTarget as HTMLDetailsElement).open && void load()}>
      <summary className="flex min-h-11 cursor-pointer items-center px-3 font-semibold">ใบนี้เป็นฉบับแก้ไขของใบเดิม? เลือกใบเดิมเพื่อเทียบ</summary>
      <div className="space-y-1.5 px-3 pb-3">
        {state.loading && <p className="text-muted-foreground">กำลังโหลดใบในโครงการนี้</p>}
        {state.error && <p className="text-danger-fg">{state.error}</p>}
        {list && list.length === 0 && !state.loading && <p className="text-muted-foreground">ไม่พบใบเดิมในโครงการนี้ภายใน 1 ปี</p>}
        {list?.map(d => (
          <button
            key={d.id}
            type="button"
            onClick={() => onPick(d)}
            className="flex w-full items-start justify-between gap-3 rounded-md border border-border px-3 py-2 text-left hover:bg-muted/50"
          >
            <span className="min-w-0">
              <span className="font-semibold">{d.pr_no}</span>
              {d.document_no ? <span className="text-muted-foreground"> · {d.document_no}</span> : null}
              <span className="block truncate text-xs text-muted-foreground">
                {d.supplier_name ?? 'ไม่ระบุผู้ขาย'} · {d.items.length} รายการ · {formatThaiDate(d.created_at)}
              </span>
            </span>
            <span className="shrink-0 tabular font-medium">{formatBaht(d.total_amount)}</span>
          </button>
        ))}
      </div>
    </details>
  )
}
