export type Permission = 'manage' | 'scan' | 'review' | 'view';

/** Who is calling. The host decides; MathScan has no login of its own. */
export interface Actor { tenantId: string; tenantName: string; userId: string; name: string; permissions: Permission[]; /** opaque host context, passed back untouched */ host?: unknown; /** set for people who may only see one place, e.g. a teacher's centre */ scope?: string; /** sees only what this person scanned, e.g. one of twenty examiners */ own?: boolean }
export interface Group { ref: string; name: string; /** marks an exam for this group must total, if the host fixes it */ maxMarks?: number }
export interface Learner { ref: string; name: string; code: string; /** shown on the sheet and in reports, e.g. { Centre: '036', Shift: 'Shift 1' } */ meta: Record<string, string> }
export interface ResultPayload {
  sheetId: string; examId: string; examTitle: string; learnerRef: string; groupRef: string;
  marks: number; maxMarks: number; correct: number; wrong: number; blank: number; accuracy: number; finalizedBy: string;
}

/** A student as found for a class test. scope: the centre the copy belongs to. result: marks that are already in the championship. */
export interface Pupil extends Learner { scope: string; result?: { marks: number; max: number; published: boolean } | null }
export type Field = 'name' | 'centre' | 'roll' | 'level' | 'shift';
export interface Details { labels: number; fields: Partial<Record<Field, { text: string; /** of the least clear letter, 0 to 1 */ sure: number; place: { x: number; y: number; w: number; h: number } }>>; texts: { text: string; sure: number; /** height as a share of the page */ size: number }[] }
export interface Places { places: { ref: string; name: string; zone?: string }[]; shifts: string[]; levels: string[]; zones?: string[]; /** levels of the running championship: a student missing there can be added */ cup?: string[] }

/** Everything a host application implements to plug MathScan in. */
export interface MathScanHost {
  authenticate(req: Request): Promise<Actor | null>;
  /** e.g. championship levels, school classes, batches */
  listGroups(actor: Actor): Promise<Group[]>;
  listLearners(actor: Actor, groupRef: string): Promise<Learner[]>;
  /** Optional: groups whose papers and results are left out of every list for now. */
  hiddenGroups?(actor: Actor): Promise<string[]>;
  /** For papers without codes: students by name, code or ref, only those the actor may see, and the places a new name can belong to. */
  findPupils?(actor: Actor, by: { q: string } | { ref: string }): Promise<Pupil[]>;
  /** Why this student cannot have a paper of this group, or null when it is fine. */
  notFor?(actor: Actor, learnerRef: string, groupRef: string): Promise<string | null>;
  places?(actor: Actor): Promise<Places>;
  /** Everyone the actor may scan for, to find a student from the page with the details. */
  roster?(actor: Actor): Promise<Pupil[]>;
  /** The championship level this student is entered in, or null: then it is a class copy. */
  cupOf?(actor: Actor, learnerRef: string): Promise<Group | null>;
  /** Enters a student who stands at the desk but not in the list. */
  addPupil?(actor: Actor, d: { name: string; code: string; place: string; shift: string; level: string }): Promise<Pupil>;
  /** Optional: marks ranges that earn a grade, per level. The table to use first comes first. */
  gradeTables?(actor: Actor): Promise<import('./own').GradeTable[]>;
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
export type PaperAnswer = { lines: number[]; sure: number; text: string; confidence: number; flags: string[]; place: { x: number; y: number; w: number; h: number } };
export type PaperTable = { /** the picture ends inside this table */ cut?: boolean; questions: PaperAnswer[] };
/** Replaceable recognition backend. */
export interface OcrProvider {
  health(): Promise<{ ok: boolean; detail: string }>;
  /** The page with name, centre and roll number: what is written there. labels: how many of these fields it has, 0 for any other page. */
  details(image: Uint8Array): Promise<Details & { image: Uint8Array; small: Uint8Array }>;
  locate(image: Uint8Array): Promise<{ small: Uint8Array; qr: string | null; sharpness: number; image: Uint8Array; /** corner marks seen, 2 to 4 */ corners?: number }>;
  /** A printed paper without codes: the picture upright, its sums and the answers under them. */
  paper(image: Uint8Array): Promise<{ small: Uint8Array; image: Uint8Array; width: number; height: number; tables: PaperTable[] }>;
  read(flat: Uint8Array, regions: Region[], corners?: number): Promise<Reading[]>;
}

export type Cell = { kind: 'sign' | 'int' | 'frac'; x: number; y: number; w: number; h: number };
export type Region = { no: number; page: number; cells: Cell[]; /** the picture is as photographed: its size in pixels */ free?: { w: number; h: number } };
export type Layout = { version: 1; pages: number; regions: Region[] };

export const KINDS = { abacus: 'Abacus', vedic: 'Vedic maths', school: 'School maths', mental: 'Mental maths', other: 'Other' } as const;
export type Settings = {
  digits: number; decimals: number; negative: boolean; format: 'horizontal' | 'vertical';
  autoAccept: number; negativeMark: number; autoFinalize: boolean; /** a person also checks every answer the reader marked wrong */ checkWrong: boolean; minutes: number | null; instructions: string;
};
export const DEFAULT_SETTINGS: Settings = { digits: 4, decimals: 0, negative: false, format: 'horizontal', autoAccept: 0.99, /* calibrated with scripts/ocr-benchmark.ts */ negativeMark: 0, autoFinalize: true, checkWrong: false, minutes: null, instructions: '' };
export type Question = { id?: string; no: number; prompt: string; lines: string[] | null; answer: string; marks: number; /** a person gives the marks */ hand?: boolean; /** the printed sum was surely read right */ proven?: boolean };
export type Verdict = 'correct' | 'wrong' | 'blank' | 'unreadable' | 'pending' | 'marked';
