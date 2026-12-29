'use client';
import { Field } from '@nexvora/ui'; import { suggestUsername } from '@suite/core/username'; import { useState } from 'react';
/** Fills the username from a name while the person has not typed their own. Clearing the field turns the suggestion back on. */
export function useUsername() {
  const [name, setName] = useState(''), [own, setOwn] = useState(''), value = own || suggestUsername(name);
  return { onName: (e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value), field: { value, onChange: (e: React.ChangeEvent<HTMLInputElement>) => { const v = e.target.value.toLowerCase().replace(/\s/g, ''); setOwn(v); if (!v) setName(''); } } };
}
export const UsernameField = ({ hint, ...p }: { hint?: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void }) => <Field label="Username" hint={hint}><input className="x-in" name="username" required autoCapitalize="none" autoComplete="off" spellCheck={false} pattern="[a-z][a-z0-9._\-]{2,29}" title="3 to 30 letters or numbers, starting with a letter" {...p} /></Field>;
