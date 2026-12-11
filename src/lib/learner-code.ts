const CODE_KEY = "amc_learner_code";

export function readRememberedLearnerCode() {
  if (typeof window === "undefined") return "";
  try {
    return localStorage.getItem(CODE_KEY) || sessionStorage.getItem("learnerCode") || "";
  } catch {
    return "";
  }
}

export function rememberLearnerCode(code: string) {
  const value = code.trim();
  if (!value || typeof window === "undefined") return;
  try {
    localStorage.setItem(CODE_KEY, value);
    sessionStorage.setItem("learnerCode", value);
  } catch {
    // Private browsing can block storage. The form still works for this visit.
  }
}
