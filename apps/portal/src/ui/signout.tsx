'use client';
import { signOut } from '@/lib/actions';
export const SignOutButton = () => <button className="x-btn" onClick={async () => { await signOut(); location.href = '/login'; }}>Sign out</button>;
