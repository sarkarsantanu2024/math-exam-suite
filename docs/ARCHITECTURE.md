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
- Ranking runs in one database function. Each level ranks by its grade table or by highest marks (Championship page). By marks, places count within a shift and students with the same marks share a place. A table for one shift wins over the general one. Positions set by hand stay.
- Two scopes: championship results belong to the head office; a centre sees only its own students, results and rank, and only after they are published. Class work (class, homework, daily and monthly papers) belongs to the centre and never changes championship results.
- PINs are hashed. Five wrong tries lock the login for 15 minutes. People may choose any 4 digits, easy ones too. Four digits remain weak by nature, so organisers should remove unused logins.
- Handwriting counts without a person only when it is clear, and is either the right answer or wrong in every digit. Everything else goes to Check, also when two pictures of the same answer disagree. What a person decided is never overwritten.

## Papers that were not printed here

- A paper without codes is recognised by its printed sums (`app/paper.py` finds the tables, `src/own.ts` matches them). It is set up once, from the first copy; the sums are read and added up, and only unclear ones are shown.
- Pictures may show any part of a sheet, from any side, in any order. Each picture adds the answers it shows. A copy is complete when every question is in. Tables cut by the edge of the picture count for the columns that are whole. Sheets lying below or beside are left out.
- If the answers of a picture contradict the copy scanned just before, it is held back as the next student's sheet, together with the pictures after it.
- The camera takes pictures by itself while the phone is held still over something new. This can be switched off; a tap always works.
- Printed digits have their own small model, `models/printed.npz`. Train it again with `training/train_printed.py`. Handwriting uses the ONNX model. Neither is trained on pupils' sheets.

## Different from the original specifications

- MathScan is connected now, not in phase 6, as requested.
- pdfkit instead of React PDF: exact positions are needed for scanning.
- No Turborepo, Redis or BullMQ: the scan queue is a database table, so there is less to host.
- Phone or username with a 4 digit PIN instead of email sign-in, as requested.

## Not built yet

SMS, WhatsApp and real email sending (notifications appear in the app only), phone push notifications, OTP, S3 or R2 picture storage, reading the name or roll number written by hand on a cover page, papers that are not tables of column sums, error monitoring.

An examiner limited to one shift can open scanned sheets of other shifts in MathScan, but cannot save marks for them.
