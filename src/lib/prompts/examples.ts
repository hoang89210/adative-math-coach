import type { GradeBandId } from "@/lib/grades";

export type StyleExample = {
  bandId: GradeBandId;
  item: string;
  whyItFits: string;
};

/**
 * Style anchors only. Prompts must tell the model not to reuse these items.
 */
export const DIAGNOSTIC_STYLE_EXAMPLES: Record<GradeBandId, StyleExample> = {
  "K-2": {
    bandId: "K-2",
    item: "You have 3 blocks. A friend gives you 2 more. How many blocks do you have now?",
    whyItFits: "Concrete, countable, one step, short sentence.",
  },
  "3-5": {
    bandId: "3-5",
    item: "A pizza is cut into 8 equal slices. You eat 3 slices. What fraction of the pizza is left?",
    whyItFits: "Fraction language with a familiar context, still one idea.",
  },
  "6-8": {
    bandId: "6-8",
    item: "A recipe uses 2 cups of flour for every 3 cups of milk. How many cups of flour are needed for 9 cups of milk?",
    whyItFits: "Ratio reasoning without a diagram or childish framing.",
  },
  "9-12": {
    bandId: "9-12",
    item: "A linear function has f(2) = 7 and a slope of 3. What is f(5)?",
    whyItFits: "Function notation at grade level, short, no diagram.",
  },
};

export const ROADMAP_STYLE_EXAMPLES: Record<GradeBandId, string> = {
  "K-2":
    "Start with counting on. When you can say how many after adding 2 more, the next adding problems will feel smaller.",
  "3-5":
    "Rebuild fraction-of-a-whole before fraction comparison. If the whole is unclear, comparing fractions turns into a guess.",
  "6-8":
    "Close the ratio gap before rates. A rate is a ratio with units, so a shaky ratio shows up again as a unit-rate error.",
  "9-12":
    "Secure slope and function notation before systems or transformations. Later items reuse that representation, so fixing it first removes a repeated miss.",
};
