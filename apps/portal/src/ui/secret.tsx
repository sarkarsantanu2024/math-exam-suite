'use client';
import { Eye, EyeOff, Lock } from 'lucide-react'; import { useState, type InputHTMLAttributes } from 'react';
/** A PIN or password with an eye to show and hide it. `pin` takes 4 digits; `open` starts readable, for a PIN that is made for somebody else. */
export function Secret({ pin, open = false, ...rest }: { pin?: boolean; open?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'>) {
  const [show, setShow] = useState(open);
  return <span className="lead"><Lock size={17} /><input className={pin ? 'x-in x-pin' : 'x-in'} type={show ? 'text' : 'password'} required {...(pin && { inputMode: 'numeric' as const, pattern: '\\d{4}', title: '4 digits', maxLength: 4 })} {...rest} /><button type="button" className="eye" aria-label={show ? 'Hide' : 'Show'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></span>;
}
