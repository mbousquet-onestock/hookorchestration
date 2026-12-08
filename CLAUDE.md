# Conventions of this OneStock extension

Read README.md first (security, hosting, OneStock API pitfalls). Rules for every change:

- OneStock credentials and tokens stay server side (`api/_lib`). The browser only talks to `/api/*`; never call
  OneStock from the front-end, never return the password.
- Every route: `handle(...)`, `tenantOf(req)` for env + site_id, validation of every input, SQL with template
  parameters filtered on env and site_id. Changes to settings require `requireAdmin(req)`.
- Before using a OneStock route, check it in the OneStock OpenAPI specification: required keys,
  `additionalProperties: false` (unknown keys are refused), allowed `fields` of GET /orders. Put uncertain order
  fields in an optional tier of `_lib/orders.ts`. Read undocumented responses tolerantly and show what could not be
  read. Add the route to `scripts/fake-onestock.mjs`.
- Keep few serverless functions (Vercel Hobby limit): group related routes in one file with a `resource` parameter.
  Never add a Vercel Cron more frequent than daily to `vercel.json` (it makes the deployment fail); scheduled work
  goes through `api/cron.ts` and the GitHub Actions workflow.
- Shared server/browser code (e.g. `services/schedule.ts`) imports with `.js` extensions and only `import type` from
  `types.ts`.
- UI: OneStock design system only (`components/os`, `styles/onestock.css`, icons of `public/icons`). Texts through
  `t('English text')` with the French translation in `services/i18n.fr.ts`; run `npm run i18n:check`.
- Before committing: `npm run lint`, `npm run i18n:check`, `npm run build`.

Sourcing hook (`api/hook.ts`, `api/_lib/sourcing.ts`, `hook-run.ts`, `hook-log.ts`):

- OneStock waits 1 second at most: no OneStock call and no blocking work on the hook path; the trace is written with
  `waitUntil`. Keep the response to `{ sourcing_candidates }` and only return candidates/quantities OneStock sent.
- Read the payload tolerantly (context nested or flat, optional keys). Every change of the strategy gets a test in
  `tests/sourcing.test.ts` (`npm test`).
