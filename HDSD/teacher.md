# Hướng dẫn cho giáo viên

Trang giáo viên có hai việc: mở **một bài** của một học sinh, hoặc mở **một lớp** để xem gap chung và giao bài luyện.

Giao diện đang dùng tiếng Anh.

## Giáo viên cần gì từ học sinh

Học sinh làm xong diagnostic sẽ có một mã bài, thường là 8 ký tự, và nút **Copy teacher link**.

Bạn cần một trong hai thứ:

- Mã bài, dán vào trang Teacher rồi bấm **Open session**.
- Link giáo viên. Mở link đó, rồi bấm **Open linked session** nếu phiên chưa tự mở.

Không dùng mã học sinh `MATH-XXXXXX` ở trang này. Mã đó là của học sinh, để xem tiến độ lâu dài. Mã trên trang Teacher là mã của **một lần làm bài**.

## Đọc bản đồ trước, soạn giáo án sau

Khi phiên mở, phần đầu là **Mastery map**.

- Đây là phần chính. Ô màu là mức vững của từng kỹ năng.
- **Foundation first** nói kỹ năng nền nên xử lý trước kỹ năng đang hổng.
- Nếu học sinh đã đăng nhập khi làm bài, bản đồ cộng các lần làm của học sinh đó, không chỉ bài đang mở.
- Lesson, prep, CFU nằm bên dưới. Dùng sau khi đã chọn kỹ năng.

Lọc domain, band, hoặc trạng thái nếu bản đồ dài. Bấm một ô để đọc kỹ năng. Có thể bấm **Practice this skill** để xem dạng bài học sinh sẽ luyện.

## Chọn một kỹ năng để soạn

Trong **Focus skill**, bấm một bước trong kế hoạch học.

Mỗi bước có thể đã có dấu CFU, Sheet, A/B/C, hoặc Lesson nếu tài liệu đó đã được tạo trước.

Sau khi chọn, dùng các nút hành động phía dưới. Cần OpenAI key trên máy, giống học sinh, vì các nút này gọi AI.

Việc thường dùng:

| Nút | Dùng khi |
| --- | --- |
| Generate lesson | Cần dàn ý bài ngắn cho một kỹ năng |
| Prep to teach | Muốn nói chuyện với app để chuẩn bị cách dạy, rồi xuất ghi chú |
| CFU guide | Cần câu hỏi kiểm tra nhanh xem học sinh hiểu chưa |
| Differentiation | Cần bài cùng kỹ năng nhưng ba mức A/B/C |
| Download | Tải lesson hoặc ghi chú prep dạng Markdown |

Prep cần có lesson trước. Nếu chưa có, app sẽ tạo lesson rồi mới mở hội thoại chuẩn bị.

## Cách dùng kết quả với học sinh

1. Nhìn foundation plan, không nhảy vào kỹ năng khó nhất.
2. Nếu nhãn là **Heuristic**, nói với học sinh đây là gợi ý cùng chủ đề ở lớp dưới, chưa phải liên kết chính thức.
3. Nếu nhãn là **Learning Commons progression**, đường đi đến từ bản đồ kiến thức.
4. Giao học sinh luyện bằng nút practice trên kết quả của các em, trong lúc các em đang đăng nhập, để bản đồ cập nhật.

## Lớp học

Vào **Classroom** từ trang Teacher, hoặc mở `/teacher/classroom`.

1. Đặt tên lớp, chọn dải lớp và jurisdiction, bấm **Create**.
2. Đưa **join code** `CLS-…` cho học sinh. Học sinh đăng nhập ở Progress rồi bấm **Join class**.
3. Giữ **teacher code** `TCH-…`. Chỉ mã này mở được danh sách lớp. Đừng đưa mã này cho học sinh.
4. **Shared gaps** là kỹ năng nền nhiều em cùng hổng. Bấm **Assign practice** để em thấy bài đó ở Progress.
5. **Generate class focus lesson** soạn một dàn ý cho gap chung nhất.
6. **Download Markdown** tải trang bìa, gap chung, bài đã giao, và lesson nếu đã tạo.

Học sinh không xem được danh sách bạn cùng lớp. Một mã bài 1:1 vẫn không mở bài của học sinh khác.

## Việc trang giáo viên chưa làm

- Chưa sửa điểm hộ học sinh.
- Chưa có điểm danh hay sổ điểm đầy đủ.
- Lesson của cả lớp là một dàn ý, không phải giáo án nhiều tiết.

## Nếu không mở được

| Việc thấy | Nên làm |
| --- | --- |
| Session not found | Kiểm tra lại mã 8 ký tự, hoặc dùng full session id trong link |
| Bản đồ trống | Học sinh chưa làm diagnostic, hoặc bài chưa gắn hồ sơ |
| Nút soạn bài lỗi | Kiểm tra OpenAI key trên máy giáo viên |
| Muốn xem cả năm của em | Nhờ em đăng nhập trang Progress bằng mã `MATH-` và PIN |
