import katex from "katex";
import "katex/dist/katex.min.css";
import { splitMath } from "@/lib/math-split";

/**
 * Renders text that may contain LaTeX ($..$, \\(..\\), \\[..\\]) with KaTeX.
 * Only the KaTeX output (trust:false, no raw HTML passthrough) is injected as HTML;
 * the surrounding text stays ordinary React text.
 */
export function MathText({ text, className }: { text: string; className?: string }) {
  return (
    <span className={className}>
      {splitMath(text).map((part, i) => {
        if (part.kind === "text") return <span key={i}>{part.value}</span>;
        let html: string;
        try {
          html = katex.renderToString(part.value, {
            displayMode: Boolean(part.display),
            throwOnError: false,
            trust: false,
            strict: "ignore",
            output: "htmlAndMathml",
          });
        } catch {
          return <span key={i}>{part.value}</span>;
        }
        return <span key={i} dangerouslySetInnerHTML={{ __html: html }} />;
      })}
    </span>
  );
}
