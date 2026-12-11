# Plan for OpenCode: Chuyển hướng Adaptive Math Coach sang Self-Learning + Homeschooling

**Mục tiêu**: Điều chỉnh app từ hướng có giáo viên/classroom sang trọng tâm **Self-learning** và **Homeschooling** (Parent view nhẹ).  
**Stack giữ nguyên**: Next.js 16, Tailwind, Supabase, OpenAI (gpt-4o-mini hoặc tương đương).  
**Nhánh**: Mỗi phase trên nhánh riêng (`feature/self-learning-phase-X`).  
**Ghi chú cho OpenCode**: Đọc README, DEPLOY.md, Adaptive-Math-Coach-Plan.md và code hiện tại trước khi sửa. Sau mỗi phase chạy build + test thủ công theo bảng Test.

---

## Tổng quan các Phase

| Phase | Tên | Mục tiêu chính | Ưu tiên |
|-------|-----|----------------|---------|
| 1 | Demo Mode + Cost Control | Dễ thử ngay, tiết kiệm OpenAI | Cao |
| 2 | Mastery Map + Root-Gap làm trung tâm | Trải nghiệm self-learning rõ ràng | Cao |
| 3 | Parent / Homeschool View nhẹ | Phụ huynh theo dõi + tải tài liệu | Trung bình |
| 4 | Practice Loop tự động mạnh hơn | Tự học không cần người lớn can thiệp nhiều | Trung bình |

**Lưu ý**: Bỏ hoặc để sau các tính năng Classroom / Class code / Assign / Aggregate gaps kiểu LMS (Phase 3 cũ trong plan trước).

---

## Phase 1: Demo Mode + Cost Control

**Mục tiêu**: Người dùng (và mày) có thể demo đầy đủ mà không cần dán key. Đồng thời giảm chi phí khi dùng key server.

### 1.1 Demo Mode hoàn chỉnh
**Tasks**:
- Tạo/cập nhật `public/demo/` với 2–3 file JSON mẫu (grade 4, 7, 10) chứa diagnostic result, roadmap, mastery heatmap, root-gaps.
- Thêm nút “Try Demo” nổi bật trên trang chủ (`/`) và hỗ trợ `/?demo=1`.
- Khi demo: bypass LLM generate, load data cố định, hiện banner “Demo Mode — sample data, nothing is saved”.
- Không ghi Supabase khi demo.

**Files chính**: `src/app/page.tsx`, `src/app/results/page.tsx`, `src/lib/demo.ts` (tạo mới nếu chưa có).

### 1.2 Cost Control (khi dùng key server / O4)
**Tasks**:
- Đảm bảo **LLM Caching** hoạt động tốt (đã có hoặc bổ sung table `amc_llm_cache` + logic trong `src/lib/llm.ts`).
- Cache key bao gồm model + prompt chính + componentId + grade.
- TTL hợp lý (7–14 ngày).
- Ưu tiên model rẻ hơn cho các task đơn giản (practice generate, study sheet) nếu có thể (gpt-4o-mini hoặc tương đương).
- Rút gọn system prompt, đặt phần tĩnh lên đầu để tận dụng prompt caching của OpenAI.
- Thêm log đơn giản số cache hit (trong `/api/health` hoặc console).

### Test Plan Phase 1
| Test | Cách test | Pass |
|------|-----------|------|
| Demo flow | Mở `/?demo=1` hoặc bấm Try Demo | Hoàn thành diagnostic → results hiện mastery map + root-gap, không cần key |
| Không ghi DB | Kiểm tra Supabase sau demo | Không có session/learner mới từ demo |
| Cache | Generate cùng một quiz 2 lần | Lần 2 nhanh hơn rõ, không call OpenAI (log) |
| Mobile demo | Test trên điện thoại | Layout ổn |

**Sau Phase 1**: Deploy preview, kiểm tra demo + cache trước khi merge.

---

## Phase 2: Mastery Map + Root-Gap làm trải nghiệm chính

**Mục tiêu**: Mở app (hoặc vào Progress) là thấy ngay mình yếu ở đâu, cần luyện nền tảng gì.

### Tasks
- Nâng cấp `/progress` thành dashboard chính:
  - Heatmap LC lớn, dễ đọc.
  - Root-gap panel đưa lên trên cùng.
  - Click cell hoặc root-gap → có nút “Practice this skill” / “Practice root skill”.
- Trang `/results` sau diagnostic: ưu tiên hiện Mastery Map + Root-Gaps trước phần roadmap text dài.
- Sau khi practice xong → refresh/cập nhật mastery map.
- Empty state rõ ràng khi chưa có data.

**Files chính**: `src/app/progress/page.tsx`, `src/app/results/page.tsx`, components mastery hiện có.

### Test Plan Phase 2
| Test | Cách test | Pass |
|------|-----------|------|
| Progress dashboard | Login learner hoặc demo → /progress | Heatmap + root-gaps hiện rõ, click được |
| Practice từ map | Click Practice | Generate quiz thành công, quay lại map cập nhật |
| Results priority | Làm diagnostic | Map hiện trước roadmap dài |
| Mobile | Test heatmap trên điện thoại | Đọc được, không vỡ layout |

---

## Phase 3: Parent / Homeschool View nhẹ

**Mục tiêu**: Phụ huynh có thể xem tiến độ của con và tải tài liệu mà không cần tính năng lớp học.

### Tasks
- Tạo trang hoặc mode “Parent view” (ví dụ `/parent` hoặc tab trong progress khi có PIN):
  - Xem mastery map + top root-gaps của learner.
  - Nút tải Study Sheet / Practice set (PDF hoặc Markdown).
  - Không có class code, assign, quản lý nhiều học sinh.
- Giữ PIN/learner hiện tại để gắn tiến độ lâu dài.
- Có thể thêm link “Share progress” đơn giản (nếu dễ).

### Test Plan Phase 3
| Test | Cách test | Pass |
|------|-----------|------|
| Parent view | Nhập PIN hoặc demo → xem map | Hiện đúng mastery + root-gaps |
| Download | Tải study sheet | File mở được, có nội dung hữu ích |
| Không LMS | Kiểm tra UI | Không có class management |

---

## Phase 4: Practice Loop tự động mạnh hơn (optional / sau)

**Mục tiêu**: Học sinh tự luyện mà ít cần can thiệp.

### Tasks (gợi ý)
- Feedback khi trả lời sai: giải thích ngắn + liên kết LC/prerequisite.
- Gợi ý “Next practice” tự động dựa trên mastery.
- Hint nhẹ (không spoil) nếu cần.

### Test
- Làm sai → nhận feedback hữu ích.
- Sau vài bài → gợi ý skill tiếp theo hợp lý.

---

## Hướng tiết kiệm cost OpenAI (khi dùng key server cho demo)

1. **Prompt Caching của OpenAI** (tự động nếu prompt >1024 token và prefix ổn định): đặt system prompt + hướng dẫn cố định lên đầu, biến đổi (LC, grade, câu hỏi) xuống cuối.
2. **App-level caching** (Supabase hoặc memory): cache kết quả generate theo componentId + mode.
3. **Model routing**: dùng model nhỏ (gpt-4o-mini hoặc rẻ hơn) cho practice/study-sheet; chỉ dùng model mạnh hơn cho diagnostic phức tạp nếu cần.
4. **Giới hạn output**: yêu cầu JSON ngắn, set max_tokens hợp lý.
5. **Demo mode thật sự**: khi demo thì không call LLM (đã có trong Phase 1).
6. Theo dõi usage trong OpenAI dashboard, log token nếu có thể.

**Gợi ý nhanh**: Làm Phase 1 trước (demo + cache) sẽ giảm cost rõ rệt cho việc show app.

---

**End of Plan**

File này giao cho OpenCode. Mỗi phase xong → test theo bảng → deploy preview → merge.  
Ưu tiên Phase 1 và Phase 2 trước.
