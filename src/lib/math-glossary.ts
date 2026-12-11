export type GlossaryEntry = {
  en: string;
  vi: string;
  inThisPiece: string;
};

/** Hand-written terms for grades 4, 7, and 10. Unknown words are omitted. */
const TERMS: GlossaryEntry[] = [
  { en: "equal parts", vi: "phần bằng nhau", inThisPiece: "các phần giống nhau của một cái toàn thể" },
  { en: "fraction", vi: "phân số", inThisPiece: "số phần so với toàn thể" },
  { en: "greater than", vi: "lớn hơn", inThisPiece: "so sánh hai phân số" },
  { en: "numerator", vi: "tử số", inThisPiece: "số phần được lấy" },
  { en: "denominator", vi: "mẫu số", inThisPiece: "số phần bằng nhau của cái toàn thể" },
  { en: "ratio", vi: "tỉ số", inThisPiece: "so sánh hai lượng" },
  { en: "unit rate", vi: "tỉ lệ đơn vị", inThisPiece: "giá trị cho một đơn vị" },
  { en: "percent", vi: "phần trăm", inThisPiece: "số phần trên 100" },
  { en: "equation", vi: "phương trình", inThisPiece: "hai vế bằng nhau" },
  { en: "expression", vi: "biểu thức", inThisPiece: "cách viết một lượng" },
  { en: "slope", vi: "độ dốc", inThisPiece: "mức tăng của hàm số" },
  { en: "function", vi: "hàm số", inThisPiece: "mỗi input có một output" },
  { en: "mean", vi: "trung bình", inThisPiece: "tổng chia cho số giá trị" },
  { en: "variable", vi: "biến", inThisPiece: "chữ cái đứng cho một số chưa biết" },
  { en: "difference of squares", vi: "hiệu hai bình phương", inThisPiece: "(x + a)(x − a) = x² − a²" },
  { en: "area", vi: "diện tích", inThisPiece: "số ô vuông phủ một hình" },
  { en: "place value", vi: "giá trị hàng", inThisPiece: "vị trí của chữ số" },
];

export function glossaryForText(text: string, limit = 8): GlossaryEntry[] {
  const hay = text.toLowerCase();
  const found = TERMS.filter((term) => hay.includes(term.en));
  found.sort((a, b) => b.en.length - a.en.length);
  const used = new Set<string>();
  const out: GlossaryEntry[] = [];
  for (const term of found) {
    if (out.length >= limit) break;
    if ([...used].some((en) => en.includes(term.en) || term.en.includes(en))) continue;
    used.add(term.en);
    out.push(term);
  }
  return out;
}

export function glossaryMarkdown(entries: GlossaryEntry[]) {
  if (!entries.length) return "";
  return [
    `## Từ trong bài này`,
    ...entries.map((e) => `- **${e.en}** — ${e.vi}. Trong bài này: ${e.inThisPiece}.`),
  ].join("\n");
}
