'use client';
import { Field } from '@nexvora/ui'; import Link from 'next/link'; import { useState } from 'react'; import { signIn } from '@/lib/actions'; import { useAct } from '@/lib/use';
export function LoginForm() {
  const [busy, act] = useAct(), [pw, setPw] = useState(false);
  return <><h2 className="x-h1">Sign in</h2><form onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget), r = await act(() => signIn(String(f.get('id')), String(f.get('pin')))); if (r) location.href = r.data.super ? '/platform' : '/'; }}>
    <Field label="Phone number or username"><input className="x-in" name="id" autoComplete="username" autoCapitalize="none" required autoFocus /></Field>
    {pw ? <Field label="Password"><input className="x-in" name="pin" type="password" autoComplete="current-password" required /></Field> : <Field label="4 digit PIN"><input className="x-in x-pin" name="pin" type="password" inputMode="numeric" pattern="\d{4}" maxLength={4} autoComplete="current-password" required /></Field>}
    <button className="x-btn p w" disabled={busy}>Sign in</button></form>
    <p style={{ marginTop: 20 }}>New here? <Link className="x-link" href="/signup">Create an account</Link></p><p className="x-soft x-sm" style={{ marginTop: 10 }}>Forgot the PIN? Your organiser can give you a new one.</p><button className="x-link x-sm" style={{ marginTop: 10 }} onClick={() => setPw(!pw)}>{pw ? 'Use a PIN' : 'Super admin: use a password'}</button></>;
}
