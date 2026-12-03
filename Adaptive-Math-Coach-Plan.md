# Adaptive Math Coach — Product Plan (Learning Commons First)

**Mục tiêu tổng**: Tận dụng tối đa feature + data sẵn có của Learning Commons (KG indexes, standards, progression, misconceptions, LC mastery + root-gap).  
**Không** làm localization Việt Nam trong các phase này.  
**Công cụ**: Opencode làm local trên repo `hoang89210/adative-math-coach`.  
**Nhánh**: Mỗi phase làm trên nhánh riêng (`feature/phase-1-polish`, `feature/phase-2-mastery`, `feature/phase-3-classroom`), merge vào `main` sau khi test pass.

**Quy tắc chung**:
- Sau khi hoàn thành + test pass một Phase → tạo **1 Skeleton Diagram feature** trên nhánh tính năng của Product (xem cuối mỗi Phase).
- Skeleton Diagram = component React đơn giản (SVG hoặc Tailwind grid) hiển thị trạng thái tiến độ feature / roadmap trực quan, có thể đặt ở trang `/lab` hoặc `/admin` (nếu chưa có thì tạo route tạm).
- Giữ nguyên stack: Next.js 16 App Router, Tailwind, Supabase, OpenAI gpt-4o-mini, indexes JSON hiện có.
- Mỗi task có acceptance criteria rõ ràng.

---

## Phase 1: Polish UX + LLM Caching + Demo Mode
**Thời gian ước tính**: 1.5 – 2.5 tuần  
**Mục tiêu**: App dễ demo, ổn định, tiết kiệm chi phí LLM, trải nghiệm mượt khi show người khác.

### 1.1 Demo Mode
**Dev tasks**:
- Tạo folder `public/demo/` chứa 3 file JSON cố định:
  - `demo-grade-4.json`
  - `demo-grade-7.json`
  - `demo-grade-10.json`
  Mỗi file chứa: diagnostic result, roadmap, coverage, sample mastery heatmap + rootGaps.
- Thêm query `?demo=1` hoặc nút “Try Demo” trên trang `/`.
- Khi bật demo:
  - Bypass LLM generate.
  - Load data từ `public/demo/`.
  - Banner cố định “Demo Mode — sample data, nothing is saved”.
  - Disable lưu learner / session thật.
- Thêm server test key button rõ ràng hơn (đã có logic, chỉ cần UI nổi).

**Files chính cần sửa**:
- `src/app/page.tsx`
- `src/app/test/page.tsx`, `src/app/results/page.tsx`
- `src/lib/client-api-key.ts` (nếu cần)
- Tạo `src/lib/demo.ts`

**Acceptance**:
- Vào `/?demo=1` → làm xong diagnostic → results hiện đủ mastery map + root-gap mà không cần OpenAI key.
- Không ghi dữ liệu vào Supabase khi demo.

### 1.2 LLM Caching
**Dev tasks**:
- Tạo table Supabase (migration mới):
  ```sql
  CREATE TABLE IF NOT EXISTS amc_llm_cache (
    cache_key TEXT PRIMARY KEY,
    response JSONB NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    expires_at TIMESTAMPTZ
  );
  ```
- Trong `src/lib/llm.ts`:
  - Hàm `getCachedOrCall(prompt, options)` 
  - Cache key = SHA256(model + system + user + temperature + grade + componentId + mode)
  - TTL mặc định 14 ngày.
- Áp dụng cache cho các route:
  - `/api/diagnostic/generate`
  - `/api/practice/generate`
  - `/api/study-sheet/generate`
  - `/api/cfu/generate`
  - `/api/teacher/lesson/generate`
  - `/api/teacher/prep`
- Thêm metric đơn giản vào `/api/health` (optional): số cache hit gần nhất.

**Files**:
- `supabase/migrations/00x_amc_llm_cache.sql`
- `src/lib/llm.ts`
- Các route API generate liên quan

**Acceptance**:
- Gọi cùng một prompt 2 lần liên tiếp → lần 2 không call OpenAI (kiểm tra log hoặc timing).
- Cache survive restart serverless.

### 1.3 Polish UX
**Dev tasks**:
- Skeleton loading cho mọi chỗ gọi LLM (thay vì spinner đơn giản).
- Error boundary + thông báo thân thiện + nút “Retry”.
- Kiểm tra và fix responsive trên mobile (ưu tiên `/`, `/results`, `/progress`, `/teacher`).
- Nổi bật session code + “Copy teacher link”.
- Empty states rõ ràng (“No mastery data yet — finish a diagnostic while signed in”).

**Acceptance**:
- Làm full flow trên điện thoại không bị vỡ layout.
- Demo mode + cache hoạt động ổn.

### Test Plan Phase 1
| Test | Cách test | Pass criteria |
|------|-----------|---------------|
| Demo flow | Mở `/?demo=1` trên desktop + mobile | Hoàn thành diagnostic → results hiện mastery map, không cần key |
| Cache | Gọi generate quiz 2 lần cùng component | Lần 2 < 500ms, không thấy call OpenAI trong log |
| Mobile | Chrome DevTools + thiết bị thật | Không scroll ngang, nút bấm được |
| Error | Tắt mạng giữa chừng generate | Hiện thông báo + Retry hoạt động |
| Health | `GET /api/health` | `ok: true`, `dbOk: true` |

**Sau khi Phase 1 xong + test pass**:
- Tạo nhánh `feature/skeleton-phase-1`
- Thêm component `src/components/ProductSkeleton.tsx` (SVG/Tailwind đơn giản)
- Hiển thị biểu đồ skeleton 3 phase, Phase 1 tô màu “Done”, 2 & 3 “Pending”
- Đặt tạm ở `/lab` hoặc tạo route `/product-map`
- Commit message: `feat: product skeleton diagram after phase 1`

---

## Phase 2: LC Mastery Map + Root-Gap thành trải nghiệm chính
**Thời gian ước tính**: 2 – 3 tuần  
**Mục tiêu**: Người dùng mở app thấy ngay “mình yếu ở đâu, phải học nền tảng gì trước”. Đây là điểm khác biệt của Learning Commons.

### 2.1 Nâng cấp `/progress` thành Dashboard chính
**Dev tasks**:
- Làm lại `src/app/progress/page.tsx`:
  - Heatmap lớn (đã có `LcMasterySection`).
  - Filter theo domain / grade band.
  - Click vào cell LC → mở panel chi tiết + nút “Practice this skill”.
- Root-gap panel đưa lên trên cùng (hiện đang có trong component).
- Thêm nút “Start Foundation Check” từ mỗi root-gap.

**Files**:
- `src/app/progress/page.tsx`
- `src/components/LcMasterySection.tsx` (mở rộng props nếu cần)

### 2.2 Root-Gap thành hành động
**Dev tasks**:
- Từ `RootGapReport` → tạo “Foundation Plan” ngắn (1–3 skill).
- Nút “Practice root skill” gọi `/api/practice/generate` với `componentId` của root.
- Hiển thị path rõ hơn (thêm mini visual arrow hoặc list có icon).
- Khi learner login → tự động load cumulative mastery (logic đã có trong `/api/mastery`).

### 2.3 Tích hợp sâu vào flow hiện tại
**Dev tasks**:
- Trang `/results`: ưu tiên show `LcMasterySection` + root-gaps trước phần roadmap text.
- Teacher view: heatmap + root-gaps là phần chính, các nút lesson/prep là secondary.
- Sau khi practice xong → refresh mastery map (invalidate hoặc refetch).

### 2.4 Data quality nhẹ
**Dev tasks**:
- Log khi dùng heuristic vs real LC progression (console hoặc event table).
- Kiểm tra edge cases: grade K, grade 12, learner mới.

### Test Plan Phase 2
| Test | Cách test | Pass criteria |
|------|-----------|---------------|
| Progress dashboard | Login learner → vào `/progress` | Heatmap + root-gaps hiện đúng, click cell hoạt động |
| Root-gap action | Click “Practice root” | Generate quiz thành công, quay lại map cập nhật |
| Results priority | Làm diagnostic thật | Mastery map hiện trước roadmap |
| Cumulative | Làm 2 session cùng learner | Map ở `/progress` cộng dồn đúng |
| Mobile | Test trên điện thoại | Heatmap vẫn đọc được |

**Sau khi Phase 2 xong + test pass**:
- Nhánh `feature/skeleton-phase-2`
- Cập nhật `ProductSkeleton.tsx`: Phase 1 + Phase 2 = Done, Phase 3 = Pending
- Thêm chú thích ngắn “Mastery Map is now primary experience”
- Commit: `feat: product skeleton updated after phase 2`

---

## Phase 3: Teacher / Classroom
**Thời gian ước tính**: 3 – 4 tuần  
**Mục tiêu**: Giáo viên quản lý được nhóm học sinh, thấy gap chung, sinh tài liệu nhanh từ Learning Commons.

### 3.1 Classroom cơ bản
**Dev tasks**:
- Migration mới:
  ```sql
  CREATE TABLE amc_classes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    teacher_code TEXT UNIQUE,
    name TEXT,
    grade_band TEXT,
    created_at TIMESTAMPTZ DEFAULT now()
  );
  CREATE TABLE amc_class_learners (
    class_id UUID REFERENCES amc_classes(id),
    learner_id TEXT,
    joined_at TIMESTAMPTZ DEFAULT now(),
    PRIMARY KEY (class_id, learner_id)
  );
  ```
- Teacher tạo class → nhận class code.
- Học sinh join class (nhập code trên trang chủ hoặc `/progress`).
- Teacher dashboard mới: list học sinh + mini heatmap / top gaps.

**Files**:
- `supabase/migrations/00x_classes.sql`
- `src/app/teacher/classroom/page.tsx` (mới)
- `src/app/api/classroom/*` (mới)

### 3.2 Tools giáo viên mạnh hơn
**Dev tasks**:
- Từ class → tính aggregate root-gaps chung.
- Nút “Generate class focus lesson” (dùng skill LC sẵn có).
- Export PDF/Markdown đẹp hơn (cover page + heatmap tóm tắt).
- Lưu artifact đã generate vào table (hoặc dùng cache đã có).

### 3.3 Workflow thực tế
**Dev tasks**:
- Giữ nguyên session code 1:1.
- Thêm “Assign practice” từ teacher → học sinh thấy ở `/progress`.
- Lịch sử bài giáo viên đã tạo.

### Test Plan Phase 3
| Test | Cách test | Pass criteria |
|------|-----------|---------------|
| Create class | Teacher tạo class + lấy code | Học sinh join thành công |
| Aggregate | 3 học sinh join, có gap khác nhau | Dashboard hiện top gaps chung |
| Assign | Teacher assign practice | Học sinh thấy task ở `/progress` |
| Export | Download lesson | File Markdown/PDF mở được, có nội dung |
| Permission | Học sinh không thấy class của người khác | Đúng |

**Sau khi Phase 3 xong + test pass**:
- Nhánh `feature/skeleton-phase-3`
- Cập nhật `ProductSkeleton.tsx`: cả 3 phase = Done
- Thêm visual “Classroom ready”
- Commit: `feat: product skeleton completed after phase 3`

---

## Tổng quan lộ trình

```
Phase 1 (Polish + Demo + Cache)
    ↓ test pass → Skeleton Diagram v1
Phase 2 (Mastery Map + Root-Gap chính)
    ↓ test pass → Skeleton Diagram v2
Phase 3 (Teacher / Classroom)
    ↓ test pass → Skeleton Diagram v3 (hoàn thành)
```

**Ghi chú cho Opencode**:
- Luôn đọc `150426.md` + `DEPLOY.md` trước khi sửa.
- Không commit secrets.
- Sau mỗi phase: chạy `npm run build` + `npm run test` + test thủ công theo bảng trên.
- Skeleton Diagram là tính năng nhỏ, chỉ để visualize tiến độ product, không ảnh hưởng logic chính.

---

**End of Plan**  
File này dùng để giao cho Opencode làm local. Mỗi phase xong là deploy lên Vercel preview để kiểm tra trước khi merge.
