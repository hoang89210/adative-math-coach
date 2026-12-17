This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Question bank (Q1) — runbook for ops

Q1 adds the verified question bank but **does not change any route behavior**.
`QBANK_MODE` defaults to `off`; `fill` and `on` arrive in Q2/Q3.

- Migration: `supabase/migrations/011_amc_question_bank.sql`. Apply once (idempotent)
  under the owner role, never at runtime. It creates four `amc_*` tables, grants
  only `SELECT/INSERT/UPDATE` to `amc_app`, and revokes `anon`/`authenticated`.
- Verify after applying: run the migration twice (no error); as `amc_app`,
  `INSERT`/`SELECT` works and `DELETE`/DDL is denied; as `anon`/`authenticated`,
  all four tables are unreadable.
- If the table is missing or the DB is down, the store fails open: the app behaves
  exactly as before (LLM path), with a 60 s backoff on repeated errors.
- Preview A/B: set `x-qbank: off|fill|on` on a request against a Vercel Preview
  deployment. The header is ignored when `VERCEL_ENV=production`.
- No backfill is enabled here. Any `--write` backfill needs explicit owner approval.

## Learner goals (F3)

`supabase/migrations/012_amc_learner_goals.sql` stores one active standard + deadline
per learner. Apply with 011, still only after approval. Blob mode keeps goals off.
T4 can extend this table (parent PIN, daily minutes); do not add a second goals table.
