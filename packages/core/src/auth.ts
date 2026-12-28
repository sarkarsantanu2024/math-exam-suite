import { mkdir, writeFile } from 'node:fs/promises';
import { betterAuth } from 'better-auth';
import { nextCookies } from 'better-auth/next-js';
import { pool } from './db';

/** Email provider interface. Without a provider, messages are written to .data/outbox so nothing is lost silently. */
export type Mail = { to: string; subject: string; text: string };
let sender = async (m: Mail) => { await mkdir('.data/outbox', { recursive: true }); await writeFile(`.data/outbox/${Date.now()}-${m.to.replace(/[^\w.@-]/g, '_')}.txt`, `To: ${m.to}\nSubject: ${m.subject}\n\n${m.text}\n`); };
export const setMailer = (f: typeof sender) => { sender = f; };
export const sendMail = (m: Mail) => sender(m);

/** Sessions and password hashing. Its HTTP routes are deliberately NOT mounted: signing in goes through signIn() in people.ts, which enforces the PIN lock. */
export const auth = betterAuth({
  database: pool, baseURL: process.env.APP_URL, secret: process.env.AUTH_SECRET,
  emailAndPassword: { enabled: true, minPasswordLength: 4 },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
  advanced: { cookiePrefix: 'exam' }, telemetry: { enabled: false }, plugins: [nextCookies()],
});
