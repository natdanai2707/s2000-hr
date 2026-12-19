import type { NextConfig } from 'next'
import { execSync } from 'node:child_process'

// เวอร์ชันของโปรแกรม แสดงมุมซ้ายล่าง ให้รู้ว่าเครื่องที่ใช้อยู่เป็นรุ่นล่าสุดหรือยัง
// เลขเวอร์ชัน = เลข PR ล่าสุดที่ merge (จากข้อความ commit เช่น "... (#71)") ตามด้วยรหัส commit และเวลา build
function git(cmd: string): string {
  try {
    return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
}
const commitMessage = process.env.VERCEL_GIT_COMMIT_MESSAGE || git('log -1 --format=%s')
const commitSha = (process.env.VERCEL_GIT_COMMIT_SHA || git('rev-parse HEAD')).slice(0, 7)
const prNumber = /\(#(\d+)\)/.exec(commitMessage)?.[1] ?? ''
const builtAt = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }).format(new Date())

const nextConfig: NextConfig = {
  serverExternalPackages: ['exceljs'],
  env: {
    APP_VERSION: prNumber ? `v${prNumber}` : commitSha ? `dev-${commitSha}` : 'dev',
    APP_COMMIT: commitSha,
    APP_BUILT_AT: builtAt,
  },
  // ไฟล์ BOQ และรูปใบสั่งซื้ออาจเกิน 1MB ที่เป็นค่าเริ่มต้น แต่ Vercel รับ request ได้ไม่เกิน 4.5MB
  // รูปถูกย่อในเบราว์เซอร์ก่อนส่งอยู่แล้ว ค่านี้เผื่อไว้สำหรับไฟล์ Excel และ PDF
  experimental: {
    serverActions: { bodySizeLimit: '4mb' },
  },
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ]
  },
}

export default nextConfig
