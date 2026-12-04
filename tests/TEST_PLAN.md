# Kế hoạch kiểm thử — Adaptive Math Coach

**Repo:** https://github.com/hoang89210/adative-math-coach  
**Production:** https://adative-math-coach.vercel.app  
**Nhánh test:** `test/e2e-playwright` (đã merge `origin/main` @ `1f38c70`)  
**Người test:** Nga (QA)  
**Cập nhật:** 2026-11-25 (Asia/Bangkok)

Tài liệu này mô tả phạm vi E2E, nguyên tắc an toàn mặc định, dữ liệu test, kết quả kỳ vọng, cách xác minh `amc_sessions`, dọn dữ liệu theo run manifest, và mẫu báo cáo lỗi. Framework: Playwright (`tests/e2e/`).

---

## 0. Nguyên tắc an toàn mặc định (Safety defaults)

1. **Mặc định chỉ chạy local:** Khi không truyền `BASE_URL`, `playwright.config.ts` tự chạy `npm run build && npx next start -H 127.0.0.1 -p 3100` trên `http://127.0.0.1:3100` với `local-fs` (xóa `DATABASE_URL` / `POSTGRES_*` / `BLOB_READ_WRITE_TOKEN` trừ khi bật `E2E_USE_ENV_DB=1`) và **không** dùng khóa OpenAI thật (`OPENAI_API_KEY` trống, `LLM_BASE_URL=http://127.0.0.1:1/v1` để canary key vào luồng fallback nội bộ).
2. **Chặn bắn nhầm prod/preview:** Nếu truyền `BASE_URL` không phải localhost/`127.0.0.1`/`::1`, config **throw lỗi ngay** trừ khi đặt thêm `E2E_ALLOW_REMOTE=1`.
3. **Ghi dữ liệu / OpenAI thật bị gate:** Các spec ghi session hoặc gọi OpenAI thật (`diagnostic-submit.spec.ts`, `teacher-session.spec.ts`, matrix K/4/8/10 trong `grade-matrix.spec.ts`) chỉ chạy khi `RUN_E2E=1`.
4. **Dọn dữ liệu theo run manifest (`tests/e2e/global-teardown.ts`):** Mọi session/learner/rate-key tạo ra trong lần chạy được ghi vào `e2e-artifacts/run-manifest.json` (gitignored). Khi kết thúc, `global-teardown.ts` **chỉ** xóa đúng các ID đã ghi của lần chạy đó (trên `data/sessions/`, `data/learners/`, và nếu có DB URL cấu hình thì xóa theo `= ANY($1)` trên `amc_events`, `amc_sessions`, `amc_learners`, `amc_rate_limits`). Không bao giờ xóa theo pattern rộng; no-op nếu không có ID nào được ghi hoặc không cấu hình DB.
5. **Bảo mật khóa:** `OPENAI_API_KEY` chỉ đọc từ env khi `RUN_E2E=1`. Khi `RUN_E2E=1`: tắt retry, tắt HTML report, tắt trace/screenshot/video, clear input sau khi bấm Save, và `global-teardown.ts` quét xóa artifact nếu lỡ dính key.

---

## 1. Danh sách spec

| Nhóm | File | Mặc định (`npm run test:e2e`) | Gate |
|------|------|-------------------------------|------|
| Smoke read-only | `tests/e2e/smoke.spec.ts` | Chạy (7 tests): `/`, `/teacher`, `/lab`, `/progress`, `/api/health`, `/api/config`, unknown session code | Không |
| Key gating, `"Không có key"`, PIN lock, hung DB | `tests/e2e/auth-and-key-paths.spec.ts` | Chạy (6 tests): 401 `OPENAI_KEY_REQUIRED` + UI banner đỏ; 403 `x-use-server-key` khi flag tắt; canary key fallback; server test key + 429 `Retry-After`; PIN lock 5/IP+code & 10/code → 429 `Retry-After: 900`; hung DB → health `okDb:false` + `dbError` + login 503 `Retry-After` | Bỏ qua các test cần isolate/local nếu `BASE_URL` remote |
| Grade matrix + API-key panel | `tests/e2e/grade-matrix.spec.ts` | Case key ngắn `sk-short` chạy mặc định (1 test) | Matrix K, 4, 8, 10 cần `RUN_E2E=1` (4 tests) |
| Diagnostic Submit → session store | `tests/e2e/diagnostic-submit.spec.ts` | Skip | `RUN_E2E=1` (1 test) |
| Teacher session code (happy path) | `tests/e2e/teacher-session.spec.ts` | Skip | `RUN_E2E=1` (1 test) |
| Remote hardening probe | `tests/e2e/hardening.spec.ts` | Skip | `RUN_HARDENING=1` (2 tests) |

Tổng cộng: **22 tests trong 6 files** (mặc định local: **14 passed, 8 skipped**).

---

## 2. Điều kiện tiên quyết cho `RUN_E2E=1` (DB / OpenAI thật)

1. `GET {BASE_URL}/api/health` trả HTTP 200, `ok: true`, `okContent: true`.
2. Nếu `env.sessionStore === "supabase"`: **`okDb === true`** (`env.dbOk === true`). Helper `assertDbReady()` chặn chạy nếu `okDb !== true`.
3. Có `OPENAI_API_KEY` hợp lệ trong env (`sk-…`, ≥ 20 ký tự), hoặc `serverTestKeyEnabled === true` nếu test luồng server key.
4. Trên Supabase đã chạy đủ `001_amc_sessions_learners.sql`, `002_amc_rate_limits.sql` và `003_amc_lc_mastery.sql`.

---

## 3. Chi tiết các nhóm test chính

### (a) Health & Config (`PR #1` + `PR #3`)
- `GET /api/health` trả:
  - `ok`, `okContent`, `okDb` (`true | false | null`), `dbError` (chỉ có khi `okDb === false`, đã sanitize không chứa URI/password/token),
  - `serverTestKeyEnabled` (`ALLOW_SERVER_TEST_KEY=1` && có server key), `serverKeyFallbackEnabled` (`ALLOW_SERVER_KEY_FALLBACK=1` && có server key),
  - `env` (`hasOpenAiKey`, `acceptsUserApiKey: true`, `sessionStore`, `dbOk === okDb`, ...), `data.mathIndexExists === true`.
- `GET /api/config` trả `{ serverTestKeyEnabled, serverKeyFallbackEnabled }` khớp với `/api/health`.

### (b) Key gating & `"Không có key"` (`PR #3`)
- Không gửi `x-openai-api-key` và không gửi `x-use-server-key` (khi `ALLOW_SERVER_KEY_FALLBACK` tắt): `POST /api/diagnostic/generate` trả **401** `{ code: "OPENAI_KEY_REQUIRED", serverTestKeyEnabled }`, kể cả khi server có `OPENAI_API_KEY`.
- Trên UI `/`: chưa lưu key + bấm Start + xác nhận `confirm` → hiện banner đỏ `p.text-red-700` chứa `"OpenAI API key required"`.
- Khi `serverTestKeyEnabled === false`: nút `"Không có key"` ẩn; gửi header `x-use-server-key: 1` trả **403**.
- Khi `ALLOW_SERVER_TEST_KEY=1` + có server key: nút `"Không có key"` hiện, bấm đổi trạng thái sang `"đang dùng key test của server"` / `"Dùng key của tôi"`, request gửi `x-use-server-key: 1`; vượt `SERVER_TEST_KEY_MAX_CALLS` trả **429** + header `Retry-After`.
- Canary/fake key (`sk-canary-...`) qua panel vàng vẫn cho phép test luồng `/api/diagnostic/generate` fallback về câu hỏi tĩnh mà không tốn token OpenAI.

### (c) PIN rate-limit & Hung DB (`PR #1` + `PR #3`)
- `POST /api/learners` `{ action: "login", code, pin }`:
  - **5 lần sai** cùng `(IP, code)` → lần thứ 5 trả **429** + `Retry-After: 900` (`Too many login attempts. Try again later.`). Nhập đúng PIN từ IP đó trong lúc khóa vẫn trả **429**; IP khác nhập đúng PIN vẫn đăng nhập được và xóa counter.
  - **10 lần sai** cùng `code` qua nhiều IP khác nhau → lần thứ 10 trả **429** + `Retry-After: 900`. Mọi IP mới vẫn bị **429**.
- **Hung DB:** Khi Postgres không phản hồi quá `DB_CONNECT_TIMEOUT_MS` / `DB_QUERY_TIMEOUT_MS`:
  - `GET /api/health` → `ok: false`, `okContent: true`, `okDb: false`, `dbError` không chứa URI/password.
  - `POST /api/learners` login → **503** + `Retry-After` (và request tiếp theo trong `DB_FAIL_BACKOFF_MS` fail-fast ngay với **503** + `Retry-After`).

### (c2) DB down / input validation (`PR #4`, QA round 1)
- Chọn **503 + `Retry-After`** thống nhất khi DB không kết nối được / treo (giống learner create/login):
  - `POST /api/diagnostic/grade` → **503** + `Retry-After` (session không lưu được nên không trả 200 giả).
  - `POST /api/mastery {code}` và `GET /api/teacher/session?code=` → **503** + `Retry-After` (không còn 404 "session not found" giả).
  - Mọi route dùng `errorResponse()` (roadmap, study-sheet, cfu, journey, teacher/*…) cũng trả 503 khi DB timeout.
- Code không đúng định dạng (vd `ZZZZZZZZ`, không phải hex ≥ 8 ký tự / UUID) → **400** "session not found — invalid code format…" ngay, **không** query DB.
- JSON hỏng → **400** `{"error":"Invalid JSON body"}` (không lộ message parser); body > giới hạn → **413** (grade 128 KB, mastery 8 KB, khác 256 KB).
- Grade: `learnerId` nếu có phải là UUID (không thì **400**). **Không kiểm tra learner có tồn tại khi thiếu/sai token** — trả **200** `learnerLinked:false` (không lộ việc learner có tồn tại hay không). Chỉ khi token hợp lệ mới tra DB: learner không có → **404**. ≤ 30 câu, ≤ 4 LC/câu, LC id lạ bị bỏ (trả `lcIdsDropped`), ≤ 16 LC khác nhau/lần chấm.
- `POST /api/mastery {learnerId, learnerToken}` khi DB đã cấu hình nhưng down/treo → **503 + Retry-After** (không còn 200 store=memory rỗng). Memory fallback của LC mastery chỉ dùng khi **không cấu hình DB**.

### (c3) QA round 2 + thay đổi thiết kế (`PR #4`)
- **Ngưỡng:** mastered = mean ≥ **0.7** và n ≥ 3 (3/3, 4/5 là mastered); gap = (mean < 0.5 và n ≥ 2) **hoặc** (n ≥ 1 và không câu nào đúng). UI ghi rõ: "Mastered: ≥70% with ≥3 answers · Gap: <50% with ≥2, or every answer wrong."
- **Chuẩn chính (primary):** chỉ CCSS (Multi-State) hoặc bang của chính learner. Learner Multi-State **không bao giờ** thấy mã bang khác (vd Oregon `4.GM.*`) ở heatmap hay root gap. LC chỉ có chuẩn bang → dùng CCSS qua `hasStandardAlignment`; không có → nhóm "Skills without a CCSS (or your state's) standard".
- **Root gap:** cạnh KG thật trước, tối đa **1** bước heuristic, không xuống quá **2 lớp** dưới chuẩn đích; chọn tiên quyết **gần nhất có dữ liệu và đang gap** → "Ôn nền tảng: X trước khi tiếp Y". Nếu tiên quyết trực tiếp chưa có dữ liệu → "Kiểm tra nhanh nền tảng: A, B trước khi tiếp Y" + 2–3 câu kiểm tra nhanh, **không** có chữ "Ôn".
- **Sở hữu learner:** create/login trả `learnerToken` (HMAC, 7 ngày, lưu sessionStorage). Grade chỉ ghi evidence khi token hợp lệ; thiếu/sai token → vẫn chấm nhưng `learnerLinked:false` + cảnh báo trên /results. `/api/mastery {learnerId}` thiếu/sai token → **401**.
- **Rate limit grade** (bảng `amc_rate_limits`, fallback memory, cửa sổ 15 phút): 60 lần/IP, 30 lần/learner → **429 + Retry-After**.
- **Bug 6:** mã ngắn hợp lệ (vd `CF0F8624`) chỉ dùng truy vấn prefix, không bao giờ `::uuid` → không còn "invalid input syntax for type uuid" trong log Postgres.
- **/teacher:** có ghi chú "Aggregates ALL diagnostic sessions of this learner…".
- **Migration 003:** có khối `DO` cấp quyền cho `amc_app` (bỏ qua nếu role không tồn tại). App kiểm tra `to_regclass()` trước, chỉ `CREATE TABLE` khi bảng chưa có (role không có quyền CREATE vẫn dùng được DB).
- **Điểm retest cho Nga:**
  1. Learner Multi-State lớp 4, làm 2 bài → /progress: không có `4.GM.*`; dòng heatmap là 4.MD/4.G/4.OA/4.NF.
  2. 1 câu sai duy nhất trên một LC → ô đó "Gap"; 4/5 đúng → "Mastered".
  3. Root gap: sai cả kỹ năng và tiên quyết trực tiếp → "Ôn nền tảng: <tiên quyết>"; tiên quyết chưa làm → "Kiểm tra nhanh…", không "Ôn"; không gợi ý chuẩn thấp hơn quá 2 lớp.
  4. `learnerId` không tồn tại **hoặc** của người khác: không token / token sai → **200**, `learnerLinked:false`, không ghi `amc_lc_mastery`. Cố ý không lộ việc learner có tồn tại khi chưa chứng minh sở hữu (token). 404 chỉ xảy ra khi token hợp lệ nhưng learner không có trong DB.
  5. Gửi 31 lần grade có token cùng learner trong 15 phút → lần 31 = 429 + `Retry-After`.
  6. `/api/mastery {learnerId}` không token → 401; có token (đăng nhập lại /progress) → 200.
  7. Mở /teacher bằng mã ngắn → thấy ghi chú tổng hợp; log Postgres không có lỗi uuid.
  8. DB down/treo → grade, `/api/mastery {code}`, `/api/mastery {learnerId, token}`, teacher → **503 + Retry-After** (không 200 store=memory); JSON hỏng → 400.
  9. Learner đã đăng nhập từ trước khi deploy (chưa có token) → bài làm không được lưu cho tới khi đăng nhập lại. Cảnh báo trên `/results` có chữ tiếng Việt «chưa lưu» (và bản tiếng Anh đi kèm).

### (d) Diagnostic Submit → `amc_sessions` & Teacher session code (`RUN_E2E=1`)
- Grade 4 diagnostic trên `/` → trả lời 7 câu trên `/test` → Submit → `/results` hiện `Code XXXXXXXX` → `GET /api/teacher/session?sessionId=<code>` trả 200 → mở `/teacher` bằng code khớp snapshot.
- Kiểm tra DB gold-standard (khi chạy có Supabase):
  ```sql
  select id, short_code, grade, jurisdiction, percent, score, total, created_at
  from amc_sessions
  where short_code = '<SHORTCODE>' or id = '<sessionId>'::uuid;
  ```

---

## 4. Lệnh chạy

```bash
# Unit test, build, typecheck, lint
npm test
npm run build
npm run typecheck
npm run lint

# Liệt kê test
npm run test:e2e:list

# Suite E2E mặc định (an toàn, local server + local-fs, không gọi OpenAI thật)
npm run test:e2e

# Chỉ smoke
npm run test:e2e:smoke

# Chạy trên remote (BẮT BUỘC phải có E2E_ALLOW_REMOTE=1)
E2E_ALLOW_REMOTE=1 BASE_URL=https://adative-math-coach.vercel.app npm run test:e2e:smoke

# Chạy luồng ghi dữ liệu / OpenAI thật (cẩn thận khi trỏ remote)
RUN_E2E=1 E2E_ALLOW_REMOTE=1 BASE_URL=https://adative-math-coach.vercel.app npm run test:e2e
```

---

## 5. Mẫu báo cáo lỗi (bug report)

```markdown
### [BUG] <tiêu đề ngắn, 1 câu>

- **Mức độ:** Blocker / High / Medium / Low
- **Môi trường:** Local (`http://127.0.0.1:3100`) | Preview `<url>` | Production
- **Nhánh / commit:** `<sha>`
- **Thời điểm:** YYYY-MM-DD HH:mm (Asia/Bangkok)
- **Health tại lúc repro:** `ok=…`, `okContent=…`, `okDb=…`, `dbError=<redacted>`, `serverTestKeyEnabled=…`
- **Tester:** Nga

**Bước tái hiện (repro)**
1.
2.
3.

**Kết quả thực tế** (redact mọi key/URI/token)

**Kết quả kỳ vọng**
```

## Batch dec04 — fix/qa-debt

- `POST /api/practice/record` with a valid learner token while the evidence write fails: **503 + Retry-After** (DB down) or 500, body `recorded:false` plus the score; never a 200 that looks saved.
- `/api/classroom` on a DB without `amc_classes*` tables or without grants for the runtime role: **503** with "Classroom storage is not set up … apply 004 + 005"; the app runs no DDL.
- Migration `005_amc_classes_grants.sql`: GRANT only (guarded on role `amc_app`), apply after 004.
