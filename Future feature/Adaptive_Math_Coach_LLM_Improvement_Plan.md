# Plan: Cải tiến LLM cho Adaptive Math Coach
**Dự án**: Adaptive Math Learning (Adaptive Math Coach)  
**Repo**: https://github.com/hoang89210/adative-math-coach  
**Mục tiêu**: Xem xét và triển khai model LLM chuyên biệt (distill/SFT) dựa trên Learning Commons Knowledge Graph để thay thế hoặc bổ sung cho model general hiện tại (OpenAI).

**Phạm vi**: Tập trung vào data generation từ Learning Components → SFT với Unsloth → đánh giá và tích hợp.

---

## Tổng quan lộ trình

1. Chuẩn bị & hiểu rõ data KG hiện có
2. Thiết kế & generate synthetic data từ Learning Components
3. Lọc và chuẩn hóa dataset
4. Setup SFT với Unsloth
5. Đánh giá model chuyên biệt
6. Tích hợp vào app (pilot)
7. Quyết định tiếp theo (scale / hybrid / production)

---

## Bước 1: Chuẩn bị & hiểu rõ data hiện có

**Mục tiêu**: Xác nhận nguồn Learning Components, standards, progressions đang dùng trong app.

**Công việc**:
- [ ] Kiểm tra các file JSON / data index liên quan đến Learning Commons trong repo (`data/`, `src/lib/data`, mastery, root-gap…).
- [ ] Xác nhận schema đang dùng: LearningComponent (ID, description), supports StandardsFrameworkItem, buildsTowards / prerequisites, misconceptions (nếu có).
- [ ] Liệt kê các route API đang gọi LLM (diagnostic, practice, study-sheet, CFU, teacher tools…).
- [ ] Ghi lại prompt template hiện tại đang dùng.

**Output**: Tài liệu ngắn “KG data inventory” + danh sách endpoint cần thay thế/bổ sung.

**Thời gian ước tính**: 0.5–1 ngày.

---

## Bước 2: Thiết kế & Generate Synthetic Data từ Learning Components

**Mục tiêu**: Tạo dataset chất lượng cao để model học “nói chuyện theo Learning Component + root-gap”.

### 2.1. Định nghĩa các loại sample ưu tiên

| Loại task | Tỷ lệ | Mô tả ngắn |
|-----------|-------|------------|
| Practice generation | 40–50% | Sinh câu hỏi + đáp án + giải thích gắn đúng LC |
| Root-gap / prerequisite reasoning | 20–25% | Chỉ ra gap nền tảng và đề xuất thứ tự luyện tập |
| Misconception-aware feedback | 15% | Phân tích lỗi học sinh theo LC |
| Study sheet / CFU | 10–15% | Tóm tắt ngắn hoặc câu kiểm tra hiểu |

### 2.2. Prompt template gợi ý (cho teacher model)

```
You are an expert K-12 math coach grounded in Learning Commons Knowledge Graph.

Learning Component:
- ID: {lc_id}
- Description: {lc_description}
- Supports standard: {standard_code} - {standard_text}
- Grade band: {grade_band}

{optional_context: Current learner is weak on these prerequisite LCs: [...]}

Task: {task_type}
Requirements:
- Must specifically assess/explain the given Learning Component, not a broader standard.
- Include clear step-by-step reasoning.
- Mention common misconceptions when relevant.
- Output in structured, consistent format.
```

### 2.3. Quy trình generate

1. Chọn teacher model mạnh (Claude, GPT-4o, DeepSeek-R1, hoặc Qwen2.5-Math lớn).
2. Generate theo batch từ danh sách LC.
3. Lưu dưới dạng JSONL (mỗi dòng một sample).

**Mục tiêu ban đầu**: 2.000–5.000 sample chất lượng cao.

**Thời gian ước tính**: 1–2 ngày (tùy tốc độ generate và review).

---

## Bước 3: Lọc và chuẩn hóa Dataset

**Công việc bắt buộc**:
- [ ] Loại sample không đúng format hoặc không tuân thủ yêu cầu.
- [ ] Spot-check thủ công 5–10% sample.
- [ ] Loại near-duplicate (embedding similarity hoặc hash).
- [ ] Đảm bảo không có data đánh giá (eval set) lẫn vào training set.
- [ ] Chuyển về format chat (messages) phù hợp với model đích.

**Output**: File `math_coach_sft_data.jsonl` sẵn sàng train.

**Thời gian ước tính**: 0.5–1 ngày.

---

## Bước 4: Setup SFT với Unsloth

**Công cụ**: Unsloth + TRL (SFTTrainer).

### 4.1. Môi trường
- Colab (T4 free hoặc Pro), Kaggle, hoặc GPU local/cloud.
- `pip install unsloth`

### 4.2. Code skeleton tham khảo

```python
from unsloth import FastLanguageModel
from trl import SFTTrainer, SFTConfig
from datasets import load_dataset

model, tokenizer = FastLanguageModel.from_pretrained(
    model_name="unsloth/Qwen2.5-Math-7B-Instruct-bnb-4bit",
    max_seq_length=2048,
    load_in_4bit=True,
)

model = FastLanguageModel.get_peft_model(
    model,
    r=16,
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj",
                    "gate_proj", "up_proj", "down_proj"],
    lora_alpha=16,
    lora_dropout=0,
    bias="none",
)

dataset = load_dataset("json", data_files="math_coach_sft_data.jsonl", split="train")

trainer = SFTTrainer(
    model=model,
    tokenizer=tokenizer,
    train_dataset=dataset,
    args=SFTConfig(
        per_device_train_batch_size=2,
        gradient_accumulation_steps=4,
        max_steps=500,
        learning_rate=2e-4,
        logging_steps=10,
        output_dir="math-coach-lora",
    ),
)

trainer.train()
model.save_pretrained("math-coach-lora")
```

### 4.3. Hyperparameter gợi ý ban đầu
- LoRA rank: 16
- Learning rate: 2e-4
- Max sequence length: 2048
- Steps/epochs: 1 epoch hoặc 300–800 steps

**Thời gian ước tính**: 0.5–1 ngày (setup + train thử).

---

## Bước 5: Đánh giá Model chuyên biệt

**Metric domain-specific** (quan trọng hơn benchmark chung):

- [ ] Alignment rate: % câu hỏi/giải thích thực sự đúng Learning Component.
- [ ] Prerequisite / root-gap correctness.
- [ ] Chất lượng sư phạm (giải thích dễ hiểu với học sinh K-12).
- [ ] So sánh trực tiếp với model hiện tại (gpt-4o-mini hoặc tương đương) trên cùng prompt + cùng LC input.

**Cách làm**:
- Tạo held-out eval set (50–200 sample) từ LC chưa dùng để train.
- Chạy cả model mới và model cũ, chấm thủ công hoặc dùng model judge.

**Thời gian ước tính**: 1 ngày.

---

## Bước 6: Tích hợp vào App (Pilot)

- [ ] Thêm option chọn model (hoặc fallback) trong `src/lib/llm.ts`.
- [ ] Deploy model (GGUF local, vLLM, hoặc API self-host) nếu cần.
- [ ] Pilot trên một vài endpoint (ví dụ: practice generation).
- [ ] Theo dõi chi phí, latency, và chất lượng thực tế.

**Thời gian ước tính**: 1–2 ngày.

---

## Bước 7: Quyết định tiếp theo

Sau khi có kết quả đánh giá:

| Kết quả | Hướng đi |
|---------|----------|
| Model mới tốt hơn rõ rệt trên metric domain | Scale data, tinh chỉnh thêm, đưa vào production |
| Tốt một phần | Hybrid: model chuyên cho generation đơn giản + model lớn cho task phức tạp |
| Chưa tốt | Tăng chất lượng data, thử model lớn hơn, hoặc tập trung RAG thay vì pure SFT |

---

## Gợi ý Model (tham khảo)

| Ưu tiên | Model | Ghi chú |
|---------|-------|--------|
| 1 | Qwen2.5-Math-7B-Instruct | Nền toán tốt, dễ train với Unsloth |
| 2 | DeepSeek-R1-Distill-Qwen-7B / 14B | Đã có style reasoning |
| 3 | Qwen2.5-7B-Instruct hoặc Llama-3.1-8B-Instruct | Ổn định, dễ |

**Khuyến nghị bắt đầu**: Qwen2.5-Math-7B-Instruct.

---

## Lưu ý chung

- Chất lượng data quan trọng hơn số lượng.
- Luôn giữ eval set riêng.
- Bắt đầu nhỏ (2–5k sample) để iterate nhanh.
- Ghi log mọi thứ (data version, model version, metric) để dễ so sánh.

---

**File này dùng để theo dõi tiến độ cải tiến LLM cho Adaptive Math Coach.**  
Cập nhật checklist khi hoàn thành từng bước.

*Cập nhật lần cuối: 2026-12-07*
