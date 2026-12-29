export type Permission = 'manage' | 'scan' | 'review' | 'view';

/** Who is calling. The host decides; MathScan has no login of its own. */
export interface Actor { tenantId: string; tenantName: string; userId: string; name: string; permissions: Permission[]; /** opaque host context, passed back untouched */ host?: unknown }
export interface Group { ref: string; name: string; /** marks an exam for this group must total, if the host fixes it */ maxMarks?: number }
export interface Learner { ref: string; name: string; code: string; /** shown on the sheet and in reports, e.g. { Centre: '036', Shift: 'Shift 1' } */ meta: Record<string, string> }
export interface ResultPayload {
  sheetId: string; examId: string; examTitle: string; learnerRef: string; groupRef: string;
  marks: number; maxMarks: number; correct: number; wrong: number; blank: number; accuracy: number; finalizedBy: string;
}

/** Everything a host application implements to plug MathScan in. */
export interface MathScanHost {
  authenticate(req: Request): Promise<Actor | null>;
  /** e.g. championship levels, school classes, batches */
  listGroups(actor: Actor): Promise<Group[]>;
  listLearners(actor: Actor, groupRef: string): Promise<Learner[]>;
  /** Optional: groups whose papers and results are left out of every list for now. */
  hiddenGroups?(actor: Actor): Promise<string[]>;
  /** Called when a sheet is final. Must be idempotent per learnerRef. Throw to report failure; `overwrite` is set when the user confirmed replacing existing marks. */
  onResult(actor: Actor, result: ResultPayload, opts: { overwrite: boolean }): Promise<void>;
  /** Called when a final sheet is reopened. */
  onResultWithdrawn(actor: Actor, result: { sheetId: string; examId: string; learnerRef: string }): Promise<void>;
  /** Optional: tell people something needs attention. `path` is relative to the MathScan screens. */
  notify?(actor: Actor, n: { kind: 'review' | 'scan_failed' | 'undelivered'; title: string; body: string; path: string; groupRef?: string; /** who sent the picture */ userId?: string }): Promise<void>;
}

/** Private file storage for scans. */
export interface Storage { put(key: string, data: Uint8Array): Promise<void>; get(key: string): Promise<Uint8Array>; delete(key: string): Promise<void> }

export interface Reading { no: number; recognized: boolean; blank: boolean; candidates: { value: string; confidence: number }[]; confidence: number; flags: string[]; model_version: string }
/** Replaceable recognition backend. */
export interface OcrProvider {
  health(): Promise<{ ok: boolean; detail: string }>;
  split(pdf: Uint8Array, page: number): Promise<{ pages: number; image: Uint8Array }>;
  locate(image: Uint8Array): Promise<{ qr: string | null; sharpness: number; image: Uint8Array; /** corner marks seen, 2 to 4 */ corners?: number }>;
  read(flat: Uint8Array, regions: Region[], corners?: number): Promise<Reading[]>;
}

export type Cell = { kind: 'sign' | 'int' | 'frac'; x: number; y: number; w: number; h: number };
export type Region = { no: number; page: number; cells: Cell[] };
export type Layout = { version: 1; pages: number; regions: Region[] };

export const KINDS = { abacus: 'Abacus', vedic: 'Vedic maths', school: 'School maths', mental: 'Mental maths', other: 'Other' } as const;
export type Settings = {
  digits: number; decimals: number; negative: boolean; format: 'horizontal' | 'vertical';
  autoAccept: number; negativeMark: number; autoFinalize: boolean; /** a person also checks every answer the reader marked wrong */ checkWrong: boolean; minutes: number | null; instructions: string;
};
export const DEFAULT_SETTINGS: Settings = { digits: 4, decimals: 0, negative: false, format: 'horizontal', autoAccept: 0.99, /* calibrated with scripts/ocr-benchmark.ts */ negativeMark: 0, autoFinalize: true, checkWrong: false, minutes: null, instructions: '' };
export type Question = { id?: string; no: number; prompt: string; lines: string[] | null; answer: string; marks: number };
export type Verdict = 'correct' | 'wrong' | 'blank' | 'unreadable' | 'pending';
