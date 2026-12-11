import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { useSessionJson } from "./use-session-json";

const read = (f: string) => readFileSync(f, "utf8");

/** Nga N-1: demo must not call live APIs (they 401 with no key). */
test("N-1: in demo, CFU / leveled practice / tutor never call the live APIs", () => {
  const page = read("src/app/results/page.tsx");
  for (const fn of ["loadCfu", "loadDiff"]) {
    const body = page.slice(page.indexOf("async function " + fn));
    const guard = body.indexOf("if (data?.demo)");
    const call = body.indexOf("apiFetch(");
    assert.ok(guard > 0 && guard < call, fn + " must return before apiFetch in demo");
  }
  assert.match(page, /DEMO_UNAVAILABLE/);
  const tutor = read("src/components/AskTutor.tsx");
  assert.ok(tutor.indexOf("if (demo)") < tutor.indexOf("apiFetch("));
});

/** Nga N-2 / M-1: server HTML and the hydration pass must not depend on browser storage. */
test("N-2: useSessionJson renders the empty state on the server even when storage has data", () => {
  (globalThis as unknown as { sessionStorage: unknown }).sessionStorage = {
    getItem: () => JSON.stringify({ hello: "world" }),
  };
  function Probe() {
    const { value, missing } = useSessionJson<{ hello: string }>("k");
    return createElement("p", null, value ? "has:" + value.hello : "none", missing ? ":missing" : "");
  }
  const html = renderToString(createElement(Probe));
  assert.ok(html.includes("none") && !html.includes("missing") && !html.includes("has:"), html);
});

test("N-2: ApiKeyPanel / test / results pages read storage through useSyncExternalStore, not lazy useState", () => {
  assert.match(read("src/components/ApiKeyPanel.tsx"), /useSyncExternalStore\(subscribeKeyStore/);
  assert.doesNotMatch(read("src/components/ApiKeyPanel.tsx"), /useState\(\(\) => getStoredOpenAiKey/);
  for (const f of ["src/app/test/page.tsx", "src/app/results/page.tsx"]) {
    assert.match(read(f), /useSessionJson/);
    assert.doesNotMatch(read(f), /useState<[^>]*>\(\(\) => read(Test|Results)\(\)\)/);
  }
});
