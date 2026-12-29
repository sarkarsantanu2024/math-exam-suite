// The three QR codes MathScan prints. All start with "MS1:", which is what the reading service looks for. No imports, so the phone can use this file too.
export type Code = { kind: 'named' | 'plain'; token: string; page: number } | { kind: 'student'; token: string; code: string; name: string };
/** An answer sheet with the student's name on it. */
export const qrText = (token: string, page: number) => `MS1:${token}:${page}`;
/** An answer sheet without a name: it belongs to the student page scanned before it. */
export const qrPlain = (token: string, page: number) => `MS1:X:${token}:${page}`;
/** The student page. Name and roll number are inside, so the phone can show them without a connection. */
export const qrStudent = (token: string, code: string, name: string) => `MS1:S:${token}|${code.replaceAll('|', ' ').slice(0, 30)}|${[...name].slice(0, 40).join('')}`;
export function parseCode(text: string | null | undefined): Code | null {
  const p = /^MS1:(X:)?([A-Za-z0-9_-]{8,40}):(\d{1,3})$/.exec(text ?? ''); if (p) return { kind: p[1] ? 'plain' : 'named', token: p[2]!, page: Number(p[3]) };
  const s = /^MS1:S:([A-Za-z0-9_-]{8,40})\|([^|]{0,30})\|(.{0,80})$/.exec(text ?? ''); return s ? { kind: 'student', token: s[1]!, code: s[2]!, name: s[3]! } : null;
}
