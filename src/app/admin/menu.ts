import type { IconName } from '@/components/icons'

// เมนูจัดการระบบ — ใช้ร่วมกันทั้งหน้ารวมเมนู (มือถือ) และ sidebar (คอมพิวเตอร์)
export interface AdminMenu { icon: IconName; label: string; sub: string; href: string }
export interface AdminMenuGroup { title: string; items: AdminMenu[] }

export const ADMIN_MENU_GROUPS: AdminMenuGroup[] = [
  {
    title: 'งานประจำ',
    items: [
      { icon: 'checkCircle', label: 'อนุมัติทั้งหมด', sub: 'บันทึกงาน / ลา / OT ของทุกคน (แทนหัวหน้า)', href: '/admin/approvals' },
      { icon: 'receipt', label: 'รอบเงินเดือน & ไฟล์ธนาคาร', sub: 'คำนวณ · รายการปรับปรุง · ปิดรอบ · Payroll S2000', href: '/admin/payroll' },
      { icon: 'clipboard', label: 'บันทึกลาแทนพนักงาน', sub: 'ลา / ขาด / สาย ที่พนักงานไม่ได้ยื่น', href: '/admin/leave-entry' },
      { icon: 'users', label: 'สรุปทีมวันนี้', sub: 'ใครลา/อยู่ไซต์ไหน', href: '/team' },
    ],
  },
  {
    title: 'พนักงาน',
    items: [
      { icon: 'users', label: 'จัดการพนักงาน & เรท', sub: 'เพิ่ม/แก้พนักงาน ค่าแรง บัญชีธนาคาร โควต้า', href: '/admin/staff' },
      { icon: 'link', label: 'ผูก Line ID', sub: 'ตั้งค่าแจ้งเตือน LINE พนักงาน/หัวหน้า', href: '/admin/employees' },
    ],
  },
  {
    title: 'รายงาน',
    items: [
      { icon: 'briefcase', label: 'ต้นทุนแรงงานต่องาน', sub: 'รายงานต้นทุนต่อโปรเจกต์', href: '/admin/project-cost' },
      { icon: 'fileText', label: 'ใบปฏิบัติงาน (Excel)', sub: 'รายวัน แยกรายคน', href: '/admin/export-worklog' },
      { icon: 'fileText', label: 'ออก Payroll แบบเดิม (Excel)', sub: 'รายงานสรุป 4 ชีต (แบบเก่า)', href: '/admin/export' },
      { icon: 'download', label: 'สำรองข้อมูลทั้งหมด', sub: 'ดาวน์โหลดไฟล์ Excel เก็บไว้เอง', href: '/api/admin/backup' },
    ],
  },
  {
    title: 'ตั้งค่า',
    items: [
      { icon: 'calendar', label: 'วันหยุดบริษัท', sub: 'เพิ่ม/แก้วันหยุดประจำปี (OT วันหยุด 3 เท่า)', href: '/admin/holidays' },
      { icon: 'mapPin', label: 'จัดการไซต์งาน', sub: 'พิกัด GPS geofencing', href: '/admin/sites' },
      { icon: 'settings', label: 'ตั้งค่าเงินเดือน', sub: 'ปกส. · ตัวคูณ OT · หัวไฟล์ธนาคาร', href: '/admin/payroll/settings' },
      { icon: 'clock', label: 'รอบ Payroll (ล็อกการลา)', sub: 'เปิด/ปิดรอบไม่ให้ยื่นลาย้อนหลัง', href: '/admin/payroll-periods' },
    ],
  },
]
