# Exam Portal with MathScan

Runs abacus, Vedic maths and school maths competitions: centres and zones, registration, admit cards, marks, grade tables, ranking, results, certificates and reports. MathScan is a separate module that prints answer sheets, reads them from photos and saves each student's marks.

## Run it on this computer

```
pnpm install
pnpm setup      # first time: secrets and the sheet reader
pnpm db         # keep open in its own window (first time only, for the next two lines)
pnpm migrate
pnpm seed       # optional demo data
pnpm build
pnpm start      # http://localhost:3200, starts the database and reader too
```

`pnpm dev` is the same while changing code. `pnpm superadmin <username>` creates or resets the super admin and prints the password once.

Demo logins (only after `pnpm seed`, PIN 4826): organiser `9000000001`, centre `centre1`, centre staff `staff1`, examiner `examiner1`. Never load demo data into the live database.

Going online: [docs/NEON-AND-VERCEL-GUIDE.md](docs/NEON-AND-VERCEL-GUIDE.md). How it is built, and using MathScan elsewhere: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Tests

`pnpm test` (rules, database, security, scanning), `pnpm e2e` (browser, needs `pnpm start` with demo data), `pnpm bench` (reading accuracy), `pnpm typecheck`.
