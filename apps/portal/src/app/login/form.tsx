'use client';
import { Field } from '@nexvora/ui'; import { ArrowRight, User } from 'lucide-react'; import Link from 'next/link'; import { useState } from 'react'; import { signIn } from '@/lib/actions'; import { useAct } from '@/lib/use'; import { Secret } from '@/ui/secret';
export function LoginForm({ user = '' }: { user?: string }) {
  const [busy, act] = useAct(), [pw, setPw] = useState(false);
  return <><h2 className="x-h1">Welcome back</h2><p className="x-soft">Sign in to your account.</p><form onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget), r = await act(() => signIn(String(f.get('id')), String(f.get('pin')))); if (r) location.href = r.data.super ? '/platform' : '/'; }}>
    <Field label="Phone number or username"><span className="lead"><User size={17} /><input className="x-in" name="id" autoComplete="username" autoCapitalize="none" required defaultValue={user} autoFocus={!user} /></span></Field>
    {pw ? <Field label="Password"><Secret key="pw" name="pin" autoComplete="current-password" /></Field> : <Field label="4 digit PIN"><Secret key="pin" pin name="pin" autoComplete="current-password" autoFocus={!!user} /></Field>}
    <button className="x-btn p w" disabled={busy}>{busy ? 'Signing in' : <>Sign in<ArrowRight size={17} /></>}</button></form>
    <p style={{ marginTop: 20 }}>New here? <Link className="x-link" href="/signup">Create an account</Link></p><p className="x-soft x-sm" style={{ marginTop: 10 }}>Forgot the PIN? Your organiser can give you a new one.</p><button className="x-link x-sm" style={{ marginTop: 10 }} onClick={() => setPw(!pw)}>{pw ? 'Use a PIN' : 'Super admin: use a password'}</button></>;
}
