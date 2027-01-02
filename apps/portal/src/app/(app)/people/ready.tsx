'use client';
import { Sheet } from '@nexvora/ui';
export type Made = { name: string; username: string; pin: string | null };
/** A new login or a new PIN, in plain words. It stays in the list, so nothing has to be written down here. */
export const Ready = ({ made, onClose }: { made: Made; onClose: () => void }) => <Sheet title="Login is ready" onClose={onClose} foot={<button className="x-btn p" onClick={onClose}>Done</button>}><dl className="facts ready"><div><dt>Name</dt><dd>{made.name}</dd></div><div><dt>Username</dt><dd>{made.username}</dd></div><div><dt>PIN</dt><dd className="pin x-num">{made.pin}</dd></div></dl></Sheet>;
