# Hướng dẫn cho Quality Lab

Quality Lab là chỗ kiểm tra **chất lượng nội dung**, không phải chỗ chấm bài học sinh. Vào từ trang chủ, thẻ **Quality Lab**, đường dẫn `/lab`.

Người dùng trong app được gọi là Giáo vụ. Việc của lab là hỏi: câu này có đúng standard không, và lời văn có đúng tầm lớp không.

Giao diện đang dùng tiếng Anh. Cần OpenAI key trên máy thì mới chạy được hai nút đánh giá.

## Lab không làm gì

- Không thay diagnostic của học sinh.
- Không ghi điểm vào bản đồ mastery.
- Không chứng minh một câu hỏi là đúng đáp án. Nó nhận xét độ khớp với standard và độ phù hợp lứa tuổi.
- Kết quả là gợi ý để sửa nội dung, không phải quyết định cuối.

## Chuẩn bị

1. Mở `/lab`.
2. Nếu có mã bài học sinh, có thể mở session để lấy câu hỏi hoặc study sheet đã tạo. Không bắt buộc.
3. Chọn grade và jurisdiction trước khi chọn standard. Jurisdiction sai thì standard mẫu sẽ không đúng chương trình.

## Kiểm tra 1. Câu hỏi có khớp standard không

Mục **Math standards alignment**.

1. Dán nguyên câu hỏi vào ô Question.
2. Chọn standard bằng bộ chọn category. Không cần gõ mã nếu đã chọn từ danh sách.
3. Kiểm tra jurisdiction. Multi-State là Common Core style. Một bang cụ thể thì ghi đúng tên bang có trong catalog.
4. Bấm **Run math alignment**.

Đọc kết quả như một biên tập viên:

- Câu có đang hỏi đúng kỹ năng của standard, hay chỉ cùng chủ đề?
- Số, từ vựng, và bước giải có nằm trong tầm standard đó không?
- Nếu lệch, sửa câu hoặc đổi standard. Đừng giữ một mã standard cho một câu hỏi chủ đề khác.

Chạy lại sau khi sửa câu. Một lần đánh giá không đủ nếu câu đã đổi.

## Kiểm tra 2. Lời văn có đúng tầm lớp không

Mục **Grade-level appropriateness**.

1. Dán lời học sinh sẽ đọc: đề bài, lời giải thích, hoặc study sheet.
2. Điền target grade nếu muốn so với một lớp cụ thể. Để trống vẫn chạy được, nhưng ít hữu ích hơn.
3. Bấm **Run grade-level check**.

Câu hỏi cần trả lời:

- Lớp K–2 có bị chữ dài, biến số, hoặc giọng quá già không?
- Lớp 9–12 có bị giọng trẻ con, đếm đồ vật, hoặc khen quá mức không?
- Một bài viết cho lớp 4 có đang dùng ngôn ngữ lớp 8 không?

Sửa lời cho đúng band, rồi chạy lại.

## Khi nào dùng lab trong quy trình

Dùng lab **trước** khi đưa câu hỏi hoặc study sheet cho học sinh, không dùng thay bài kiểm tra.

Thứ tự gợi ý:

1. Tạo hoặc dán nội dung.
2. Chạy alignment với đúng jurisdiction.
3. Chạy grade-level với đúng lớp.
4. Sửa những chỗ lab chỉ ra.
5. Chạy lại hai kiểm tra.
6. Sau đó mới dùng nội dung trong diagnostic, practice, hoặc tài liệu giáo viên.

## Giới hạn cần nhớ khi đọc kết quả

- Lab dùng mô hình ngôn ngữ. Nó có thể bỏ sót hoặc nghiêm quá.
- Không có hình trong hầu hết câu hỏi của app. Đừng kết luận một câu “thiếu hình” là lỗi nếu câu được viết để giải không cần hình.
- Heuristic trong bản đồ học sinh không phải kết quả của lab. Lab không kiểm tra root-gap.
- Catalog không có mọi cách diễn đạt của mọi bang. Nếu không tìm thấy standard, kiểm tra lại grade và jurisdiction trước khi kết luận dữ liệu thiếu.

## Việc nên ghi lại khi báo lỗi nội dung

- Lớp mục tiêu.
- Jurisdiction.
- Mã standard.
- Nguyên văn câu hoặc đoạn đã dán.
- Kết luận lab nói gì, và bạn không đồng ý ở điểm nào.

Không dán OpenAI key vào báo cáo.
