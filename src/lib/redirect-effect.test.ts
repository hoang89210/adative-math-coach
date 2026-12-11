import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

/** Lead item: /test and /results hung when opened without a session (router.replace during render). */
describe("direct visit without a session redirects from an effect", () => {
  for (const f of ["src/app/test/page.tsx", "src/app/results/page.tsx"]) {
    test(f, () => {
      const src = fs.readFileSync(path.join(process.cwd(), f), "utf8");
      assert.doesNotMatch(src, /if \(missing\) \{\s*router\.replace/, "no router.replace in the render body");
      assert.match(src, /useEffect\(\(\) => \{\s*if \(missing\) router\.replace\("\/"\);/);
    });
  }
});
