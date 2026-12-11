# Pythagoras — Plan Tổng Hợp: Scaffolding + Teacher Bot  
**Version: 10122026**  
**Mục đích**: Để Agent trong OpenCode có thể code thêm chức năng Scaffolding và Bot hỗ trợ dựa trên Study Sheet.

---

## 1. Tổng quan vai trò

| Thành phần | Vai trò | Ghi chú |
|------------|---------|---------|
| **Pythagoras** | Giáo viên chủ nhiệm | Hệ thống chính: sinh Study Sheet, mastery, scaffolding, spaced repetition |
| **DeepTutor** | Mentor / Gia sư | Chỉ hỗ trợ hỏi đáp bám tài liệu + citation. Chạy như microservice |
| **OATutor** | Tham khảo | Chỉ học ý tưởng Scaffolding, không nhúng code |

---

## 2. Scaffolding (Ưu tiên cao)

### Yêu cầu
- Chia Study Sheet / bài tập (sinh từ Learning Component) thành các bước nhỏ.
- Mỗi bước có thể có hint.
- Có timer: học sinh phải chờ một khoảng thời gian mới được xem hint.
- Lưu lịch sử đúng/sai/dùng hint để hỗ trợ spaced repetition đơn giản.

### Cấu trúc dữ liệu mẫu
```json
{
  "study_sheet_id": "ss_frac_001",
  "learning_component": "Equivalent Fractions",
  "steps": [
    {
      "step_id": 1,
      "instruction": "Nhân tử số và mẫu số của 3/4 với cùng một số.",
      "hint": "Thử nhân với 2.",
      "expected": "6/8",
      "delay_seconds": 45
    }
  ]
}
```

### Hành vi cần code
- Hiển thị từng bước.
- Khóa nút hint trong thời gian `delay_seconds`.
- Ghi nhận kết quả từng bước (đúng / sai / dùng hint).
- Ưu tiên xuất hiện lại các bước yếu ở các Study Sheet sau (phiên bản đơn giản).

---

## 3. Teacher Bot (DeepTutor)

### Yêu cầu
- Chạy DeepTutor như một service riêng.
- Pythagoras gọi sang khi học sinh cần “Hỏi thêm” hoặc giải thích sâu về Study Sheet.
- Bot phải trả lời bám đúng tài liệu đã upload và có citation.
- Không dùng memory 3 lớp phức tạp và các module research/visualize.

### Cách tích hợp
1. Self-host DeepTutor.
2. Upload Study Sheet vào knowledge base của DeepTutor.
3. Pythagoras gọi API / WebSocket của DeepTutor khi cần.
4. Hiển thị câu trả lời + citation trong giao diện Pythagoras.

### Bộ não LLM cho Teacher Bot
| Giai đoạn | Nguồn LLM | Ghi chú |
|-----------|-----------|---------|
| Ngay bây giờ | API (GPT-4o / Claude / Qwen) | Để test nhanh |
| Trung hạn | Model distill Qwen2.5-Math của Pythagoras | Chạy bằng vLLM, trỏ DeepTutor sang endpoint này |
| Dài hạn | Model được tinh chỉnh thêm cho vai trò gia sư | Sau khi có dữ liệu chat thực tế |

---

## 4. Thứ tự triển khai cho OpenCode

| Phase | Công việc | Ưu tiên |
|-------|-----------|---------|
| 1 | Thiết kế cấu trúc dữ liệu Scaffolding cho Study Sheet | Cao |
| 2 | Code giao diện hiển thị từng bước + timer khóa hint | Cao |
| 3 | Lưu lịch sử kết quả từng bước (đúng/sai/hint) | Cao |
| 4 | Self-host DeepTutor và test upload Study Sheet | Trung bình |
| 5 | Tích hợp nút “Hỏi thêm” trong Pythagoras gọi sang DeepTutor | Trung bình |
| 6 | Thêm logic ưu tiên xuất hiện lại bước yếu (spaced đơn giản) | Trung bình |
| 7 | Chuyển Teacher Bot sang model distill (khi có) | Thấp |

---

## 5. Những thứ không làm trong plan này
- Không chạy song song BKT với hệ thống Beta posterior hiện tại.
- Không dùng memory 3 lớp (L1/L2/L3) của DeepTutor.
- Không dùng các module research, visualize, immersive reading.
- Không nhúng nguyên OATutor.

---

## 6. Ghi chú cho Agent
- Scaffolding chỉ là lớp hỗ trợ trên Study Sheet đã được sinh ra.
- DeepTutor chỉ đóng vai trò Mentor, không thay thế logic chính của Pythagoras.
- Ưu tiên làm Scaffolding + timer trước, Teacher Bot làm sau.
- Mọi dữ liệu cá nhân học sinh vẫn nằm trong Pythagoras.

---

**Kết thúc plan version 10122026**
