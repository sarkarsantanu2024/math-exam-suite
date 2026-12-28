'use client';
export default function Err({ reset }: { reset: () => void }) { return <div className="public"><h1 className="x-h1">This page could not be opened</h1><p>Try again. If it keeps happening, tell your administrator what you were doing.</p><button className="x-btn p" onClick={reset}>Try again</button></div>; }
