# How it is built

| Folder | Job | Knows about |
|---|---|---|
| `apps/portal` | screens, downloads, sign-in (Next.js) | core, ui, print |
| `packages/core` | rules, permissions, portal database (Prisma, schema `public`) | print |
| `packages/mathscan` | the scanning product: own API, screens and database schema `mathscan` | ui, print |
| `packages/mathscan/ocr-service` | reads pictures (Python, ONNX) | nothing |
| `packages/mathscan-portal` | the only bridge between the two products | core, mathscan |
| `packages/ui`, `packages/print` | shared look; A4 PDF, Excel, CSV | nothing |

## Taking MathScan out and putting it back

- **Hide it:** remove `mathscan` from `MODULES` and restart. The menu entry disappears and its addresses return 404.
- **Remove it from the code:** `pnpm module unplug mathscan`, `pnpm install`, `pnpm build`. Marks already saved stay in Results.
- **Put it back:** `pnpm module plug mathscan`, `pnpm install`, `pnpm build`.
- **Delete its data for good:** `pnpm module drop-data mathscan --yes`.

## Using MathScan in another project

1. Copy `packages/mathscan`, `packages/ui` and `packages/print`.
2. Run `migrateMathScan(ownerUrl, appRole)` from `@nexvora/mathscan/migrate` on any PostgreSQL database.
3. Write a `MathScanHost` (see `packages/mathscan/src/types.ts`): who is signed in, the list of groups and learners, and what to do with a result. `packages/mathscan-portal/src/index.ts` is a complete example.
4. Mount `createMathScan({...}).handle` as a route and show `<MathScanApp />` from `@nexvora/mathscan/ui`.

## Data and security

- Every company's rows are separated by PostgreSQL row level security. The app signs in as `portal_app`, which cannot bypass it. Company, role, centre, zone and shift are set for each transaction.
- Marks keep the original value, the adjusted value, the reason and the person. The history cannot be edited by the app.
- Ranking runs in one database function. A grade table decides the position; without one, highest marks rank first. A table for one shift wins over the general one. Positions set by hand stay.
- PINs are hashed. Five wrong tries lock the login for 15 minutes. People may choose any 4 digits, easy ones too. Four digits remain weak by nature, so organisers should remove unused logins.
- A reading is accepted without a person only at 99% certainty and with no doubt flags. Everything else goes to Check.

## Different from the original specifications

- MathScan is connected now, not in phase 6, as requested.
- pdfkit instead of React PDF: exact positions are needed for scanning.
- No Turborepo, Redis or BullMQ: the scan queue is a database table, so there is less to host.
- Phone or username with a 4 digit PIN instead of email sign-in, as requested.

## Not built yet

SMS, WhatsApp and real email sending (notifications appear in the app only), phone push notifications, OTP, import from an older system, S3 or R2 picture storage, reading worksheets that were not printed by MathScan, error monitoring.

An examiner limited to one shift can open scanned sheets of other shifts in MathScan, but cannot save marks for them.
