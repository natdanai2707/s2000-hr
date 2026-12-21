'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { uploadBoqPreview, importBoq, type UploadPreviewResult } from '@/actions/boq'
import { BOQ_COLUMN_LABELS, type BoqColumnKey, type ColumnMapping } from '@/lib/boq/split'
import { formatBaht } from '@/lib/format'
import { suggestContract } from '@/lib/boq/verify'
import type { BoqVersionType } from '@/lib/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { Alert } from '@/components/ui/alert'
import { FormField } from './common'
import { useErrorToast } from './toast'


const COLUMN_KEYS: BoqColumnKey[] = [
  'item_no', 'description', 'unit', 'qty', 'material_price', 'labor_price', 'total', 'markup_pct',
  'material_cost', 'labor_cost', 'material_total', 'labor_total', 'unit_rate', 'material_cost_total', 'labor_cost_total',
]

// initialFile: ไฟล์ที่แนบมาตั้งแต่หน้าเปิดงาน อ่านให้ทันทีโดยไม่ต้องเลือกไฟล์ซ้ำ
export function BoqImportWizard({
  projectId,
  hasConfirmed,
  initialType,
  currentContract,
  initialFile,
  suggestedSetLabel = 'งานเพิ่ม 1',
  onImported,
}: {
  projectId: string
  hasConfirmed: boolean
  initialType: BoqVersionType
  currentContract: number
  initialFile?: File | null
  // ชื่อชุดถัดไปสำหรับ BOQ งานเพิ่ม เช่น "งานเพิ่ม 2"
  suggestedSetLabel?: string
  // นำเข้าหลายไฟล์ต่อกัน (เช่นไฟล์จากไลน์): เรียกแทนการไปหน้า BOQ
  onImported?: (versionId: string) => void | Promise<void>
}) {
  const router = useRouter()
  const [type, setType] = useState<BoqVersionType>(initialType)
  const [markup, setMarkup] = useState('0')
  const [note, setNote] = useState('')
  // เพิ่ม BOQ ชุดใหม่ในงานเดิม: ชื่อชุดนำหน้าหมวดจากไฟล์นี้ เว้นว่าง = แก้ BOQ เดิม (VO) ไม่แยกชุด
  const [setLabel, setSetLabel] = useState(suggestedSetLabel)
  const [preview, setPreview] = useState<UploadPreviewResult | null>(null)
  const [mappings, setMappings] = useState<Record<string, ColumnMapping>>({})
  const [include, setInclude] = useState<Record<string, boolean>>({})
  const [edited, setEdited] = useState<Record<string, boolean>>({})
  const [error, setError] = useState<string | null>(null)
  useErrorToast(error)
  const [pending, setPending] = useState(false)
  // มูลค่าสัญญาที่อ่านได้จากไฟล์ ผู้ใช้แก้ได้ ถ้ายังไม่แก้จะตามชีตที่เลือกนำเข้า
  const [contractText, setContractText] = useState<string | null>(null)
  const [applyContract, setApplyContract] = useState(true)
  const [ackIssues, setAckIssues] = useState(false)
  // ไฟล์แนบมาจากหน้าเปิดงาน: ไม่ต้องเลือกไฟล์ซ้ำ แสดงสถานะการอ่านแทนช่องเลือกไฟล์ จนกว่าผู้ใช้จะขอเปลี่ยนไฟล์
  const [changingFile, setChangingFile] = useState(false)
  const showPicker = !initialFile || changingFile

  async function upload(fd: FormData) {
    setPending(true)
    setError(null)
    const res = await uploadBoqPreview(projectId, fd)
    setPending(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    setPreview(res.data)
    const m: Record<string, ColumnMapping> = {}
    const inc: Record<string, boolean> = {}
    for (const s of res.data.sheets) {
      m[s.name] = s.mapping
      inc[s.name] = s.suggested
    }
    setMappings(m)
    setInclude(inc)
    setEdited({})
    setContractText(null)
    // BOQ ใหม่ตั้งเป็นมูลค่าสัญญา งานเพิ่มบวกเข้ามูลค่าสัญญา ผู้ใช้ติ๊กออกได้
    setApplyContract(type === 'quotation' || setLabel.trim() !== '')
    setAckIssues(false)
  }

  async function onUpload(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    await upload(new FormData(e.currentTarget))
  }

  const autoRead = useRef(false)
  useEffect(() => {
    if (!initialFile || autoRead.current) return
    autoRead.current = true
    const fd = new FormData()
    fd.set('file', initialFile)
    void upload(fd)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile])

  const contractSuggestion = useMemo(() => {
    if (!preview) return null
    return suggestContract(preview.sheets.map(s => ({ name: s.name, is_detail: s.is_detail, included: include[s.name] ?? false, contract: s.contract })))
  }, [preview, include])
  const contractValue = contractText ?? (contractSuggestion ? contractSuggestion.amount.toFixed(2) : '')
  const issueCount = preview ? preview.sheets.reduce((n, s) => n + s.check_issues.length, 0) : 0

  // ตัวเลขรวมของชีตที่เลือก คำนวณจากทั้งชีตฝั่งเซิร์ฟเวอร์ตอนอัปโหลด
  const previewSummary = useMemo(() => {
    if (!preview) return null
    let items = 0
    let sections = 0
    let cost = 0
    let stale = false
    for (const s of preview.sheets) {
      if (!include[s.name]) continue
      if (edited[s.name]) stale = true
      items += s.item_count
      sections += s.section_count
      cost += s.cost_total
    }
    return { items, sections, cost, stale }
  }, [preview, include, edited])

  async function onImport() {
    if (!preview) return
    setPending(true)
    setError(null)
    const res = await importBoq(
      projectId,
      preview.file_path,
      preview.file_name,
      type,
      preview.sheets.map(s => ({
        name: s.name,
        mapping: mappings[s.name] ?? {},
        layout: s.layout,
        include: include[s.name] ?? false,
      })),
      Number(markup) || 0,
      note,
      applyContract && Number(contractValue) > 0 ? { mode: type === 'variation_order' ? 'add' : 'set', amount: Number(contractValue) } : null,
      type === 'variation_order' ? setLabel : null
    )
    setPending(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    if (res.data.contract_error) {
      setError(`นำเข้า BOQ แล้ว แต่บันทึกมูลค่าสัญญาไม่สำเร็จ: ${res.data.contract_error} แก้ได้ที่หน้าแก้ไขโครงการ`)
      return
    }
    if (onImported) {
      await onImported(res.data.version_id)
      return
    }
    router.push(`/projects/${projectId}/boq/${res.data.version_id}`)
    router.refresh()
  }

  const allMapped = preview
    ? preview.sheets.every(s => !include[s.name] || (mappings[s.name]?.description !== undefined && mappings[s.name]?.description !== null && mappings[s.name]?.qty !== undefined && mappings[s.name]?.qty !== null))
    : false

  return (
    <div className="space-y-4 max-w-4xl">
      {error && <Alert tone="danger">{error}</Alert>}

      <form onSubmit={onUpload} className="rounded-xl border border-border bg-card p-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField label="ประเภท">
            <Select value={type} onChange={e => setType(e.target.value as BoqVersionType)}>
              {hasConfirmed && <option value="variation_order">เพิ่ม BOQ ชุดใหม่ (งานเพิ่มใน job เดิม / VO)</option>}
              <option value="quotation">{hasConfirmed ? 'BOQ ใหม่ แทนชุดเดิมทั้งหมด' : 'BOQ ใหม่ (ใบเสนอราคา)'}</option>
            </Select>
          </FormField>
          <FormField label="markup เริ่มต้น (%)" hint="ใช้เมื่อไฟล์ไม่มีคอลัมน์ markup">
            <Input type="number" step="0.01" inputMode="decimal" value={markup} onChange={e => setMarkup(e.target.value)} />
          </FormField>
          <FormField label="หมายเหตุ">
            <Input value={note} onChange={e => setNote(e.target.value)} placeholder={type === 'variation_order' ? 'เช่น ใบเสนอราคางานรางน้ำเพิ่ม' : 'เช่น BOQ ฉบับลงนาม'} />
          </FormField>
        </div>
        {type === 'variation_order' && (
          <FormField label="ชื่อชุดงานเพิ่ม" hint="หมวดจากไฟล์นี้จะขึ้นต้นด้วยชื่อชุด และหน้าโครงการแยกยอดให้ทีละชุด เว้นว่างถ้าเป็นการแก้ BOQ เดิมไม่ใช่งานเพิ่ม">
            <Input value={setLabel} onChange={e => setSetLabel(e.target.value)} placeholder="เช่น งานเพิ่ม 1 หรือ งานรางน้ำ" maxLength={60} />
          </FormField>
        )}
        {showPicker ? (
          <FormField label="ไฟล์ BOQ (.xlsx)" hint="รองรับหลายชีต แถวหัวข้อหมวดที่ไม่มีปริมาณจะกลายเป็นหมวด แถวที่มีราคาวัสดุและแรงงานแยกกันจะแตกเป็น 2 รายการ">
            <Input type="file" name="file" accept=".xlsx" required />
          </FormField>
        ) : (
          <div className="rounded border-l-4 border-l-primary bg-muted/50 px-3 py-3 space-y-2">
            <div className="text-sm font-semibold break-all">ไฟล์ BOQ: {initialFile!.name}</div>
            {pending ? (
              <p className="text-sm animate-pulse">กำลังอ่านไฟล์ที่แนบมา ใช้เวลาประมาณ 30 วินาทีถึง 1 นาที ไม่ต้องอัปโหลดใหม่ อย่าออกจากหน้านี้</p>
            ) : preview ? (
              <p className="text-sm">อ่านไฟล์แล้ว ตรวจรายการด้านล่าง แล้วกดนำเข้าที่ท้ายหน้า</p>
            ) : (
              <p className="text-sm text-danger-fg">อ่านไฟล์ไม่สำเร็จ กดอ่านใหม่ หรือเลือกไฟล์อื่น</p>
            )}
            {!pending && (
              <div className="flex flex-wrap gap-2">
                {!preview && (
                  <Button
                    type="button"
                    onClick={() => {
                      const fd = new FormData()
                      fd.set('file', initialFile!)
                      void upload(fd)
                    }}
                  >
                    อ่านใหม่
                  </Button>
                )}
                <Button type="button" variant="outline" onClick={() => setChangingFile(true)}>เลือกไฟล์อื่น</Button>
              </div>
            )}
          </div>
        )}
        {type === 'variation_order' && (
          <Alert tone="info">
            ระบบรวมรายการจากไฟล์นี้ต่อท้าย BOQ ที่ยืนยันแล้ว เป็นร่างให้ตรวจในหน้าถัดไป เมื่อฝ่ายบริหารกดยืนยัน
            โครงการจะมีรายการและงบของทุกชุดรวมกัน ต้นทุนที่เกิดไปแล้วยังผูกกับรายการเดิม มูลค่าของชุดนี้บวกเข้ามูลค่าสัญญา
          </Alert>
        )}
        {type === 'quotation' && hasConfirmed && (
          <Alert tone="warning">
            BOQ ใหม่จะแทน BOQ ที่ยืนยันแล้วทั้งชุดเมื่อกดยืนยัน ถ้าเป็นงานเพิ่มใน job เดิม ให้เลือก เพิ่ม BOQ ชุดใหม่
          </Alert>
        )}
        {showPicker && (
          <div className="flex justify-end">
            <Button type="submit" disabled={pending}>{pending ? 'กำลังอ่านไฟล์' : 'อัปโหลดและดูตัวอย่าง'}</Button>
          </div>
        )}
      </form>

      {preview && (
        <div className="space-y-4">
          {preview.sheets.map(sheet => (
            <div key={sheet.name} className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">ชีต {sheet.name}</div>
                  <div className="text-xs text-muted-foreground">
                    {sheet.row_count} แถว · หัวตาราง {sheet.header_rows} แถว · ข้อมูลเริ่มแถว {sheet.layout.data_start_row} ·{' '}
                    {sheet.mapping_source === 'template'
                      ? 'ใช้รูปแบบที่บันทึกไว้จากการนำเข้าครั้งก่อน (Claude อ่านซ้ำแล้วตรงกัน)'
                      : sheet.mapping_source === 'ai'
                        ? `Claude อ่านโครงให้ ความมั่นใจ ${confidenceLabel(sheet.ai_confidence)}`
                        : sheet.ai_status === 'unused'
                          ? 'Claude อ่านแล้วแตกรายการไม่ได้ จึงใช้กฎพื้นฐานแทน กรุณาตรวจสอบให้ละเอียด'
                          : 'ตรวจจับด้วยกฎพื้นฐาน กรุณาตรวจสอบให้ละเอียด'}
                  </div>
                  <div className="text-xs mt-0.5">
                    {sheet.item_count > 0 ? (
                      <span className="text-foreground">
                        แตกได้ {sheet.section_count} หมวด {sheet.item_count} รายการ ต้นทุนรวม {formatBaht(sheet.cost_total)} บาท
                        {sheet.cost_mode && ` · ราคาขายรวม ${formatBaht(sheet.sell_total)} บาท`}
                        {edited[sheet.name] && <span className="text-muted-foreground"> (คำนวณใหม่หลังนำเข้า)</span>}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">ไม่พบรายการที่นำเข้าได้จากชีตนี้</span>
                    )}
                  </div>
                  {!sheet.suggested && sheet.item_count > 0 && (
                    <div className="text-xs text-warning-fg mt-0.5">
                      ชีตนี้ไม่มีคอลัมน์ราคาวัสดุหรือค่าแรง อาจเป็นใบเสนอราคา ถ้านำเข้าพร้อมชีต BOQ จะนับต้นทุนซ้ำ
                    </div>
                  )}
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="w-4 h-4" checked={include[sheet.name] ?? false} onChange={e => setInclude(v => ({ ...v, [sheet.name]: e.target.checked }))} />
                  นำเข้าชีตนี้
                </label>
              </div>

              <div className="grid gap-2 grid-cols-2 md:grid-cols-4">
                {COLUMN_KEYS.map(key => (
                  <div key={key} className="space-y-1">
                    <label className="text-xs text-muted-foreground">{BOQ_COLUMN_LABELS[key]}{(key === 'description' || key === 'qty') ? ' *' : ''}</label>
                    <Select
                      className="h-9 text-sm"
                      value={mappings[sheet.name]?.[key] ?? ''}
                      onChange={e => {
                        setMappings(m => ({ ...m, [sheet.name]: { ...m[sheet.name], [key]: e.target.value === '' ? null : Number(e.target.value) } }))
                        setEdited(v => ({ ...v, [sheet.name]: true }))
                      }}
                    >
                      <option value="">ไม่มี</option>
                      {sheet.headers.map((h, idx) => (
                        <option key={idx} value={idx}>
                          {String.fromCharCode(65 + (idx % 26))}{idx >= 26 ? Math.floor(idx / 26) : ''}: {h || '(ว่าง)'}
                        </option>
                      ))}
                    </Select>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="text-xs min-w-full">
                  <thead className="bg-muted">
                    <tr>
                      {sheet.headers.map((h, idx) => (
                        <th key={idx} className="px-2 py-1 text-left whitespace-nowrap font-medium">{h || `คอลัมน์ ${idx + 1}`}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sheet.preview.map((row, r) => (
                      <tr key={r} className="border-t border-border">
                        {sheet.headers.map((_, c) => (
                          <td key={c} className="px-2 py-1 whitespace-nowrap">{row[c] === null || row[c] === undefined ? '' : String(row[c])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted-foreground">แสดงตัวอย่าง 20 แถวแรก</p>
              {sheet.ai_warnings.length > 0 && include[sheet.name] && (
                <Alert tone="info">
                  ข้อสังเกตจากการอ่านไฟล์: {sheet.ai_warnings.join(' · ')}
                </Alert>
              )}
              {sheet.cost_mode && include[sheet.name] && sheet.item_count > 0 && sheet.missing_cost_items >= sheet.item_count && (
                <Alert tone="danger">
                  คอลัมน์ต้นทุนที่จับไว้ไม่มีตัวเลขเลยสักรายการ น่าจะจับผิดคอลัมน์ ถ้านำเข้าตอนนี้ต้นทุนจะเท่าราคาขายทุกรายการ
                  กรุณาเลือกคอลัมน์ต้นทุนวัสดุต่อหน่วยและต้นทุนค่าแรงต่อหน่วยให้ถูกด้านบน
                </Alert>
              )}
              {sheet.cost_mode && include[sheet.name] && (
                <Alert tone="info">
                  ไฟล์นี้มีคอลัมน์ต้นทุนที่ผู้ประมาณราคาทดไว้ ระบบใช้เป็นงบต้นทุน และใช้ราคาวัสดุและค่าแรงในตาราง BOQ เป็นราคาขาย
                  ถ้าสั่งซื้อแพงกว่าต้นทุนนี้ ระบบจะเตือนในหน้าบันทึกการสั่งซื้อ
                  {sheet.missing_cost_items > 0 && ` มี ${sheet.missing_cost_items} รายการที่ไม่มีต้นทุนในไฟล์ ระบบใช้ราคาขายเป็นต้นทุนแทน ควรตรวจในหน้าเวอร์ชัน`}
                  {' '}ถ้าไม่ต้องการ ให้เลือก ไม่มี ที่ช่องต้นทุนวัสดุต่อหน่วยและต้นทุนค่าแรงต่อหน่วย
                </Alert>
              )}
              {sheet.ai_status === 'off' && include[sheet.name] && (
                <Alert tone="warning">
                  ระบบยังเรียก Claude ไม่ได้ เพราะไม่พบ ANTHROPIC_API_KEY บนเซิร์ฟเวอร์ ระบบจึงเดาคอลัมน์จากชื่อหัวตาราง
                  ถ้าหัวคอลัมน์ในไฟล์สะกดไม่เหมือนมาตรฐาน อาจจับผิด กรุณาตรวจการจับคู่ด้านบนให้ครบก่อนนำเข้า
                </Alert>
              )}
              {sheet.ai_status === 'failed' && include[sheet.name] && (
                <Alert tone="warning">
                  เรียก Claude ไม่สำเร็จ ({sheet.ai_error}) ระบบจึงเดาคอลัมน์จากชื่อหัวตาราง กรุณาตรวจการจับคู่ด้านบนให้ครบก่อนนำเข้า
                </Alert>
              )}
              {sheet.check_issues.length > 0 ? (
                <Alert tone="danger">
                  <div className="font-medium">
                    ตัวเลขในไฟล์คำนวณไม่ตรง {sheet.check_issues.length} จุด จากที่ตรวจ {sheet.check_count} จุด
                    {edited[sheet.name] && ' (ตรวจด้วยการจับคู่คอลัมน์ก่อนแก้)'}
                  </div>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {sheet.check_issues.map((i, k) => (
                      <li key={k}>แถว {i.row} · {i.label}: {i.message}</li>
                    ))}
                  </ul>
                </Alert>
              ) : (
                sheet.check_count > 0 && (
                  <p className="text-xs text-success-fg">ตรวจตัวเลขที่คำนวณไว้ในไฟล์ {sheet.check_count} จุด ถูกต้องทั้งหมด</p>
                )
              )}
              {sheet.markup_column_rejected && include[sheet.name] && (
                <Alert tone="warning">
                  ชีตนี้มีคอลัมน์ที่ชื่อคล้ายเปอร์เซ็นต์กำไร แต่ค่าข้างในไม่ใช่เปอร์เซ็นต์ (เช่นคอลัมน์ราคาที่มี % อยู่ในชื่อ)
                  ระบบจึงไม่ใช้คอลัมน์นั้น และใช้ค่า markup เริ่มต้นที่กรอกไว้ด้านบนแทนทุกรายการ
                </Alert>
              )}
              {sheet.deduction_headings.length > 0 && include[sheet.name] && (
                <Alert tone="info">
                  พบหัวข้องานลด: {sheet.deduction_headings.join(' / ')} ระบบนำเข้า {sheet.deduction_items} รายการใต้หัวข้อนี้เป็นปริมาณติดลบ
                  ยอดต้นทุนที่แสดงด้านบนหักงานลดออกแล้ว รายการติดลบใช้ขอซื้อหรือบันทึกค่าใช้จ่ายไม่ได้
                  ถ้าหัวข้อไหนไม่ใช่งานลดจริง แก้ปริมาณเป็นบวกได้ในหน้าเวอร์ชันก่อนกดยืนยัน
                </Alert>
              )}
            </div>
          ))}

          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="font-semibold">มูลค่าสัญญา</div>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label={type === 'variation_order' ? `มูลค่าของ${setLabel.trim() ? ` ${setLabel.trim()}` : ' VO นี้'} (ไม่รวม VAT)` : 'มูลค่าสัญญา (ไม่รวม VAT)'}>
                <Input type="number" step="0.01" min="0" inputMode="decimal" value={contractValue} onChange={e => setContractText(e.target.value)} />
              </FormField>
              <div className="text-xs text-muted-foreground sm:pt-6 space-y-0.5">
                {contractSuggestion ? (
                  <div>
                    อ่านจากชีต {contractSuggestion.sheet}
                    {contractSuggestion.row !== null && ` แถว ${contractSuggestion.row}`}
                    {contractSuggestion.label && ` (${contractSuggestion.label.slice(0, 50)})`}
                    {contractSuggestion.source === 'ai' ? ' โดย Claude' : ' ด้วยกฎพื้นฐาน'}
                    {contractText !== null && ' · แก้ตัวเลขเองแล้ว'}
                  </div>
                ) : (
                  <div>ไม่พบยอดรวมในไฟล์ กรอกเองได้</div>
                )}
                <div>มูลค่าสัญญาปัจจุบันของโครงการ {formatBaht(currentContract)} บาท</div>
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="w-4 h-4" checked={applyContract} onChange={e => setApplyContract(e.target.checked)} />
              {type === 'variation_order' ? 'บวกยอดนี้เพิ่มเข้ามูลค่าสัญญาของโครงการ' : 'ตั้งยอดนี้เป็นมูลค่าสัญญาของโครงการ'}
            </label>
          </div>

          {issueCount > 0 && (
            <label className="flex items-start gap-2 rounded-xl border border-border bg-card p-4 text-sm">
              <input type="checkbox" className="w-4 h-4 mt-0.5" checked={ackIssues} onChange={e => setAckIssues(e.target.checked)} />
              <span>
                รับทราบว่าไฟล์มีตัวเลขคำนวณไม่ตรง {issueCount} จุด งบต้นทุนในระบบคำนวณจาก ปริมาณ × ราคาต่อหน่วย ไม่ได้ใช้ยอดรวมในไฟล์
                ถ้าราคาต่อหน่วยหรือปริมาณในไฟล์ผิด ให้แก้ไฟล์แล้วนำเข้าใหม่ หรือแก้ในหน้าเวอร์ชันก่อนยืนยัน
              </span>
            </label>
          )}

          <div className="rounded-xl border border-border bg-card p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <span className="text-muted-foreground">รวมที่จะนำเข้า </span>
              {previewSummary?.sections ?? 0} หมวด {previewSummary?.items ?? 0} รายการ ต้นทุนรวม{' '}
              {formatBaht(previewSummary?.cost ?? 0)} บาท
              {previewSummary?.stale && <span className="text-muted-foreground"> (ยังไม่รวมการจับคู่คอลัมน์ที่เพิ่งแก้)</span>}
            </div>
            <Button onClick={onImport} disabled={pending || !allMapped || (issueCount > 0 && !ackIssues)}>{pending ? 'กำลังนำเข้า' : 'นำเข้า BOQ'}</Button>
          </div>
          {!allMapped && <Alert tone="warning">กรุณาจับคู่คอลัมน์ รายการ และ ปริมาณ ให้ครบทุกชีตที่เลือก</Alert>}
        </div>
      )}
      <SummaryHint />
    </div>
  )
}

function confidenceLabel(c: 'high' | 'medium' | 'low' | null): string {
  if (c === 'high') return 'สูง'
  if (c === 'medium') return 'ปานกลาง'
  if (c === 'low') return 'ต่ำ ควรตรวจละเอียด'
  return '-'
}

function SummaryHint() {
  return (
    <p className="text-xs text-muted-foreground">
      หลังนำเข้า ระบบจะแสดงมูลค่าต้นทุนรวม ราคาขายรวม และกำไรคาดหวังแยกตามหมวดในหน้า BOQ เวอร์ชัน ปุ่มยืนยัน BOQ เห็นเฉพาะฝ่ายบริหาร
    </p>
  )
}
