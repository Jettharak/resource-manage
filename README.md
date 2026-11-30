# Resource Planning

แอปจัดสรรกำลังคน (แทนไฟล์ Excel) รันได้ 2 แบบจากโค้ดชุดเดียวกัน

| โหมด | คำสั่ง | ข้อมูลอยู่ที่ |
|---|---|---|
| Electron (ใช้คนเดียว) | `npm run dev` / `npm run dist` | `userData/app.db` (+ backup รายวัน 30 วันใน `userData/backups`) |
| Web (Fastify) | `npm run web:build && npm run web:start` → http://127.0.0.1:3000 | `data/app.db` (ปรับด้วย `DB_FILE`) |
| Web dev | `npm run web:dev` | เหมือนข้างบน, UI ที่ :5173 |

ทดสอบ: `npm test` (import `samples/Resource_Planning_v1.2.xlsx` แล้วเทียบตัวเลขกับ Excel) · `npm run typecheck`

## โครงสร้าง
```
src/core/      ไม่ผูก Electron/HTTP: schema (zod), SQLite, repo, import/export xlsx, interface PlanningApi
src/main/      Electron main: เรียก core ผ่าน IPC + native file dialog
src/preload/   contextBridge (เปิดเฉพาะ method ที่กำหนด)
src/server/    Fastify: เรียก core ตัวเดียวกันผ่าน POST /api/<method>
src/renderer/  React UI ใช้ร่วมกัน (เลือก IPC หรือ HTTP อัตโนมัติใน api.ts)
```
เพิ่ม method ใหม่: เพิ่มใน `PlanningApi` (types.ts) → `Repo` → `createApi` → รายชื่อ method ใน main / preload / server / renderer api.ts

## ข้อควรรู้
- **ใช้ `node:sqlite` (built-in)** แทน better-sqlite3 เพื่อไม่ต้อง rebuild native module ระหว่าง Electron กับ Node (ยังมีสถานะ experimental ใน Node 22 ถ้าจะ lock เวอร์ชันให้ทดสอบหลังอัปเกรด)
- **Web server ยังไม่มี auth** จึง bind `127.0.0.1` เท่านั้นโดยดีฟอลต์ อย่าตั้ง `HOST=0.0.0.0` ก่อนเพิ่ม login
- **สถานะ Resource ต่างจาก Excel:** สูตรเดิมติดป้ายสลับ (คนที่ Available 0% ถูกเรียก "Unassigned" และ Dashboard นับรวมเป็น "มี Capacity เหลือ" ทำให้ได้ 24 ทั้งที่ว่างจริง 9 คน) แอปนี้แก้เป็น: 100% = Fully Allocated, 0% = Unassigned, ที่เหลือ = Available ส่วน Available FTE ตรงกับ Excel (7.5)
- Import จะ **แทนที่ข้อมูลทั้งหมด** (มี confirm); ID แบบ `AL001` ถูกสร้างใหม่จากลำดับแถว

## Build เป็นแอป (Electron)
```
npm install
npm run dist          # → release/Resource Planning-<ver>-arm64.dmg และ .zip (macOS)
```
- build ได้เฉพาะระบบปฏิบัติการที่รันอยู่ (Windows installer ให้ build บนเครื่อง Windows: `npx electron-builder --win`) ยังไม่ได้ทดสอบฝั่ง Windows
- ยังไม่ได้ sign (`mac.identity: null`) → บนเครื่องอื่น macOS จะเตือนครั้งแรก: คลิกขวาที่แอป → Open หรือรัน `xattr -dr com.apple.quarantine "/Applications/Resource Planning.app"` ถ้าองค์กรบล็อกต้องขอ IT whitelist หรือใช้ Apple Developer ID เพื่อ sign + notarize
- ไอคอนแอป: ต้นฉบับ `build/icon.svg` (โทนม่วง ไม่ใช้โลโก้จริง) → `build/icon.png` 1024px และ `build/icon.icns`; Windows ให้ electron-builder แปลงจาก `icon.png` ให้เอง ถ้าแก้ SVG ให้เรนเดอร์ PNG ใหม่แล้วสร้าง .icns ด้วย `iconutil`
- ข้อมูลอยู่ที่ `~/Library/Application Support/resource-planning/app.db` (mac) — ติดตั้งเวอร์ชันใหม่ทับได้ ข้อมูลไม่หาย; migration ของ DB รันอัตโนมัติ
