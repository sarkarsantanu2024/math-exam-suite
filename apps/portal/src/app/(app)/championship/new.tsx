'use client';
import type { Lookups } from '@suite/core'; import { useState } from 'react'; import { CupSheet } from './cup';
export function NewOnly(p: { zones: Lookups['zones']; centres: Lookups['centres']; master: { id: string; code: string }[] }) { const [on, set] = useState(false);
  return <><div className="x-panel x-empty"><b>No championship yet</b>Name the exam, say who takes part, and choose the levels. Times, halls and grade tables come after that.<br /><button className="x-btn p" onClick={() => set(true)}>Set up a championship</button></div>{on && <CupSheet champ={null} all={[]} {...p} onClose={() => set(false)} />}</>; }
