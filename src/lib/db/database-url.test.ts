import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveDatabaseUrl } from "./client.ts";

const URLS = {
  amc: "postgres://u:p@amc-preview.example.com:6543/postgres",
  prisma: "postgres://u:p@prisma.example.com:6543/postgres",
  postgres: "postgres://u:p@postgres.example.com:5432/postgres",
  database: "postgres://u:p@database.example.com:5432/postgres",
  nonPooling: "postgres://u:p@nonpooling.example.com:5432/postgres",
} as const;

type EnvMap = Partial<Record<string, string>>;

function env(overrides: EnvMap): NodeJS.ProcessEnv {
  return overrides as NodeJS.ProcessEnv;
}

describe("resolveDatabaseUrl (preview DB isolation)", () => {
  it("D-DB-1: AMC_DATABASE_URL wins over every production variable", () => {
    assert.equal(
      resolveDatabaseUrl(
        env({
          AMC_DATABASE_URL: URLS.amc,
          POSTGRES_PRISMA_URL: URLS.prisma,
          POSTGRES_URL: URLS.postgres,
          DATABASE_URL: URLS.database,
          POSTGRES_URL_NON_POOLING: URLS.nonPooling,
        }),
      ),
      URLS.amc,
    );
  });

  it("D-DB-2: a blank AMC_DATABASE_URL is ignored and the old chain applies", () => {
    assert.equal(
      resolveDatabaseUrl(
        env({
          AMC_DATABASE_URL: "   ",
          POSTGRES_PRISMA_URL: URLS.prisma,
          POSTGRES_URL: URLS.postgres,
          DATABASE_URL: URLS.database,
        }),
      ),
      URLS.prisma,
    );
  });

  it("D-DB-3: the legacy precedence is unchanged when no preview override exists", () => {
    const cases: Array<[EnvMap, string]> = [
      [{ POSTGRES_PRISMA_URL: URLS.prisma, POSTGRES_URL: URLS.postgres }, URLS.prisma],
      [{ POSTGRES_URL: URLS.postgres, DATABASE_URL: URLS.database }, URLS.postgres],
      [{ DATABASE_URL: URLS.database, POSTGRES_URL_NON_POOLING: URLS.nonPooling }, URLS.database],
      [{ POSTGRES_URL_NON_POOLING: URLS.nonPooling }, URLS.nonPooling],
    ];
    for (const [input, expected] of cases) {
      assert.equal(resolveDatabaseUrl(env(input)), expected);
    }
  });

  it("D-DB-4: whitespace around the chosen value is trimmed", () => {
    assert.equal(
      resolveDatabaseUrl(env({ AMC_DATABASE_URL: `  ${URLS.amc}  ` })),
      URLS.amc,
    );
  });

  it("D-DB-5: no URL configured returns null (local-fs session store)", () => {
    assert.equal(resolveDatabaseUrl(env({})), null);
  });
});
