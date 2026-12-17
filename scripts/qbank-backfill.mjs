/**
 * Q5 backfill. Default is dry-run: print what would be inserted, write nothing.
 * --write is refused here until the owner approves a budget. Do not point this
 * at production without that approval.
 */
const write = process.argv.includes("--write");
if (write) {
  console.error("Refusing --write. Backfill spends LLM money and needs owner approval.");
  process.exit(2);
}
console.log("qbank-backfill dry-run");
console.log("Would read amc_llm_cache and session quizzes, run the validation gate, and insert verified rows.");
console.log("No database connection opened. No rows written.");
