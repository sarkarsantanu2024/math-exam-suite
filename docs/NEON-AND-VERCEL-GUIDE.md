# Put the Exam Portal online: Vercel, Neon and your subdomain

Examples use `exam.nexvoratechnologies.co.in`. Replace `exam` with the name you want, everywhere it appears.

| Part | Where it runs | Needed for |
|---|---|---|
| Portal (website and app) | Vercel | everything |
| Database | Neon | everything |
| Sheet reader (reads handwriting) | any host that runs Docker, for example Render | scanning only |

The portal works without the sheet reader. Students, marks, grade tables, results, reports and printing are all available. Scanned photos wait safely and are read once the reader is connected.

## Before you start

- A Vercel account. Vercel's free Hobby plan is for personal, non-commercial use, so a business needs Pro.
- A Neon account. The free plan stores 1 GB per project and stops accepting new data when full.
- Access to the DNS settings of `nexvoratechnologies.co.in`.
- This project on your computer, with Node.js 22 or newer and pnpm. Run `pnpm install` once in the project folder.

## Step 1. Upload to Vercel

1. Put the project in a **private** GitHub repository. `.gitignore` already keeps passwords (`.env` files) and local data out.
2. In Vercel choose **Add New, Project** and import the repository.
3. Set **Root Directory** to `apps/portal`. Leave the build settings alone; they are read from `apps/portal/vercel.json`.
4. Press **Deploy**. The build succeeds without a database. Sign-in does not work until step 4.

## Step 2. Create the Neon database

1. In Neon choose **New Project**.
2. Name: `exam-portal`. Postgres version: **17**. Region: **AWS Asia Pacific (Singapore)**. It is the nearest one to India, and the portal is set to run in Singapore too. The region cannot be changed later.
3. Open **Connect**, keep the role `neondb_owner`, and copy the connection string. It starts with `postgresql://neondb_owner:`

Do not create tables by hand and do not paste this string into Vercel. It is the master key; the app gets its own restricted login in the next step.

## Step 3. Set up the database with one command

In the project folder on your computer:

```
pnpm neon
```

It asks for the connection string, then for the web address: `https://exam.nexvoratechnologies.co.in`

It then:

1. creates all tables, security rules and the restricted login `portal_app`
2. checks that this login works and cannot see any company's data by itself
3. creates the super admin and **shows the password once**. Write it down
4. writes the file `.env.vercel` with everything Vercel needs

You can run it again at any time. It keeps your data and only adds what is new.

## Step 4. Give Vercel the settings

1. Open `.env.vercel` in a text editor and copy everything.
2. In Vercel open the project, **Settings, Environment Variables**, and paste into the first name field. Vercel splits the lines for you.
3. Choose **Production** only, then save.
4. Open **Deployments**, and on the newest one choose **Redeploy**.

| Name | What it is |
|---|---|
| `DATABASE_URL` | restricted login through Neon's pooled address |
| `DB_POOL` | database connections per server, 5 |
| `APP_URL` | your web address, used for QR codes on certificates |
| `AUTH_SECRET` | protects sign-ins. Changing it signs everyone out |
| `MODULES` | `mathscan` shows the scanning module. Empty hides it |
| `MATHSCAN_STORAGE` | `database`, because Vercel does not keep files |
| `OCR_URL`, `OCR_TOKEN` | address and password of the sheet reader, see step 6 |

## Step 5. Connect the subdomain

1. In Vercel open **Settings, Domains** and add `exam.nexvoratechnologies.co.in`.
2. Vercel shows a CNAME record. At your DNS provider add it:

| Type | Name | Value |
|---|---|---|
| CNAME | `exam` | the value Vercel shows for your project |

3. Enter only `exam` as the name, not the full address. On Cloudflare set the record to **DNS only** (grey cloud).
4. Wait until Vercel shows the domain as valid. This often takes minutes but can take up to 48 hours. HTTPS is added automatically.

## Step 6. Connect the sheet reader (for scanning)

The reader is a small Docker service in `packages/mathscan/ocr-service`. On Render, for example:

1. **New, Web Service**, choose the same repository.
2. Root Directory `packages/mathscan/ocr-service`, language **Docker**, region **Singapore**.
3. Choose a plan with at least 1 GB of memory. Plans that go to sleep make the first scan slow.
4. Add the environment variable `OCR_TOKEN` with the value from `.env.vercel`. Set the health check path to `/health`.
5. After it starts, copy its address (`https://…`) into `OCR_URL` in Vercel, without a slash at the end, and redeploy.

## Step 7. Check that it works

1. `https://exam.nexvoratechnologies.co.in/api/health` shows `{"ok":true}`.
2. Sign in: choose **Super admin: use a password**, username `superadmin`.
3. In another browser open `/signup` and create your company account.
4. Under **Scan** there is no red line saying the reading service is not running.
5. On an Android phone open the address in Chrome, then **More, My account, Install app**.

## Later

- **Update the app:** push to GitHub; Vercel deploys by itself. If a file in a `migrations` folder was added, run `pnpm neon` first.
- **New super admin password** (PowerShell, in the project folder):
  ```
  $env:DATABASE_URL="<DATABASE_URL from .env.vercel>"; $env:DATABASE_OWNER_URL="<Neon connection string without -pooler>"; pnpm superadmin superadmin
  ```
  Close that window afterwards.
- **Backups:** Neon can restore to an earlier moment; how far back depends on your plan. Before an exam day also download the Excel reports.
- **Space:** expect about 1 to 2 MB per scanned page, so 1 GB holds roughly 500 to 1,000 pages. Move to a paid Neon plan before a large competition.
- **Large PDFs:** Vercel accepts uploads up to 4.5 MB. Photos are made smaller automatically. Split larger PDFs, or use photos.

## If something goes wrong

| You see | Do this |
|---|---|
| "Something went wrong" when signing in | `DATABASE_URL` is missing or wrong in Vercel, or you have not redeployed since adding it |
| `/api/health` shows `{"ok":false}` | same as above |
| Build fails with "No Next.js version detected" | Root Directory is not `apps/portal` |
| `pnpm neon` says Neon could not be reached | copy the connection string again and check the internet connection |
| Certificate QR codes open the wrong address | correct `APP_URL` in Vercel and redeploy, then print again |
| "The reading service is not running" | check `OCR_URL` and that `OCR_TOKEN` is the same in both places |
