/**
 * Read-only readiness check for the classroom tables (migrations 004 + 005).
 * The runtime role (amc_app) has no CREATE privilege, so the app must never
 * issue DDL; if the tables are missing or not granted we say so clearly.
 */

export const CLASSROOM_TABLES = [
  "amc_classes",
  "amc_class_learners",
  "amc_class_assignments",
] as const;

export class ClassroomSchemaError extends Error {
  readonly missing: string[];
  readonly noAccess: string[];
  constructor(missing: string[], noAccess: string[]) {
    const parts: string[] = [];
    if (missing.length) parts.push(`missing tables: ${missing.join(", ")}`);
    if (noAccess.length) parts.push(`no access to: ${noAccess.join(", ")}`);
    super(
      `Classroom storage is not set up (${parts.join("; ")}). ` +
        "Apply supabase/migrations/004_amc_classes.sql and 007_amc_classes_grants.sql.",
    );
    this.name = "ClassroomSchemaError";
    this.missing = missing;
    this.noAccess = noAccess;
  }
}

type QueryFn = (
  sql: string,
  params?: unknown[],
) => Promise<{ rows: Array<Record<string, unknown>> }>;

const CHECK_SQL = `
select n.name,
       to_regclass(n.name) is not null as present,
       coalesce(
         has_table_privilege(to_regclass(n.name), 'SELECT')
         and has_table_privilege(to_regclass(n.name), 'INSERT')
         and has_table_privilege(to_regclass(n.name), 'UPDATE'),
         false
       ) as usable
from unnest($1::text[]) as n(name)`;

/** Throws ClassroomSchemaError unless every classroom table exists and is usable. */
export async function verifyClassroomSchema(query: QueryFn): Promise<void> {
  const { rows } = await query(CHECK_SQL, [[...CLASSROOM_TABLES]]);
  const byName = new Map(rows.map((r) => [String(r.name), r]));
  const missing: string[] = [];
  const noAccess: string[] = [];
  for (const t of CLASSROOM_TABLES) {
    const r = byName.get(t);
    if (!r || !r.present) missing.push(t);
    else if (!r.usable) noAccess.push(t);
  }
  if (missing.length || noAccess.length) throw new ClassroomSchemaError(missing, noAccess);
}
