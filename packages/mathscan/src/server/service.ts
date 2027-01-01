import { randomBytes } from 'node:crypto';
import { readSheet } from '@nexvora/print';
import { z } from 'zod';
import { canonical, classify, evaluate, fitsBoxes, total } from '../evaluate';
import { GENERATORS, generate } from '../generate';
import { parseCode, place } from '../layout';
import { bandsProblem, clear, COPIES, CUP, gradeOf, join, matchPaper, settle, sittingOf, sumOf, twin, type Band, type OwnLayout, type OwnPage } from '../own';
import { sheetsPdf, type Paper, type PrintStyle } from '../pdf';
import { DEFAULT_SETTINGS, KINDS, type PaperAnswer, type PaperTable, type Pupil, type Actor, type Layout, type Learner, type MathScanHost, type OcrProvider, type Question, type Settings, type Storage, type Verdict } from '../types';
import type { database, Tx } from './db';
import { PageProblem } from './providers';

export class Problem extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }
const notFound = (what: string) => new Problem(404, 'not_found', `${what} was not found.`);

export const SettingsIn = z.object({
  digits: z.number().int().min(1).max(10), decimals: z.number().int().min(0).max(4), negative: z.boolean(), format: z.enum(['horizontal', 'vertical']),
  autoAccept: z.number().min(0.8).max(1), negativeMark: z.number().min(0).max(100), autoFinalize: z.boolean(), checkWrong: z.boolean(), minutes: z.number().int().min(1).max(600).nullable(), instructions: z.string().max(220),
});
export const ExamIn = z.object({ title: z.string().trim().min(2).max(120), kind: z.enum(Object.keys(KINDS) as [keyof typeof KINDS]), groupRef: z.string().min(1), settings: SettingsIn.partial().default({}) });
export const QuestionIn = z.object({ prompt: z.string().trim().min(1).max(160), lines: z.array(z.string().regex(/^-?\d+(\.\d+)?$/)).min(2).max(20).nullable().default(null), answer: z.string().max(20), marks: z.number().min(0).max(1000) });
export const GenerateIn = z.object({ type: z.enum(Object.keys(GENERATORS) as [keyof typeof GENERATORS]), count: z.number().int().min(1).max(200), digits: z.number().int().min(1).max(6), digits2: z.number().int().min(1).max(6).default(1), rows: z.number().int().min(2).max(15).default(3), marks: z.number().min(0).max(100).default(1), seed: z.number().int().optional(), append: z.boolean().default(false) });

type ExamRow = { blank_token: string | null; id: string; title: string; kind: string; group_ref: string; group_name: string; status: string; settings: Settings; layout: Layout | null; own: boolean; cadence: string | null; scope: string | null };
type SheetRow = { id: string; exam_id: string; token: string; learner_ref: string; learner_name: string; learner_code: string; learner_meta: Record<string, string>; status: string; remarks: string | null; named: boolean; scope: string | null; batch: string | null; sitting: string };

export const PaperIn = z.object({ scanId: z.uuid(), title: z.string().trim().min(2).max(120), level: z.string().trim().max(40).default(''), cadence: z.enum(Object.keys(COPIES) as [keyof typeof COPIES]), addTo: z.uuid().nullable().default(null),
  tables: z.array(z.object({ title: z.string().trim().max(80).default(''), marks: z.number().min(0).max(1000), questions: z.array(z.object({ lines: z.array(z.number().int().min(-1e6).max(1e6)).min(1).max(20) })).min(1).max(30) })).min(1).max(12),
  hand: z.array(z.object({ prompt: z.string().trim().min(2).max(120), marks: z.number().positive().max(1000) })).max(20).default([]), bands: z.lazy(() => BandsIn).nullable().default(null) /* null: the grade table of the level counts, also when it is changed later */ });
export const BandsIn = z.array(z.object({ position: z.number().int().min(1).max(99), min: z.number().min(0), max: z.number() })).max(20);
export const NameIn = z.object({ ref: z.string().max(80).nullable().default(null), name: z.string().trim().max(120).default(''), code: z.string().trim().max(40).default(''), place: z.string().max(80).default(''), shift: z.string().trim().max(60).default(''), level: z.string().trim().max(40).default(''), heldOn: z.iso.date(), replace: z.boolean().default(false) });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export const HIDE = `e.group_ref <> all(string_to_array(coalesce(current_setting('mathscan.hidden', true), ''), ','))`;
export type Deps = { host: MathScanHost; storage: Storage; ocr: OcrProvider; withTenant: ReturnType<typeof database> };

/** The group of all papers without codes. It is no level of a championship. */
export const OWN = 'class';
export function createService({ host, storage, ocr, withTenant }: Deps) {
  const run = <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => withTenant(a.tenantId, fn, a.scope);
  /** For lists: leaves out the groups the host has hidden. HIDE goes into the where clause of a query on exams e. */
  const view = async <T>(a: Actor, fn: (tx: Tx) => Promise<T>) => { const h = await host.hiddenGroups?.(a) ?? []; return run(a, async (tx) => { await tx.q(`select set_config('mathscan.hidden', $1, true)`, [h.join(',')]); return fn(tx); }); };
  /** Marks to grade: a class paper has its own ranges, a championship sheet those of its level and shift. */
  async function grader(a: Actor) { const ts = await host.gradeTables?.(a) ?? []; return (x: { own: boolean; group_ref: string; group_name: string; bands?: Band[] | null; learner_meta: Record<string, string>; marks: unknown; max_marks: unknown }) => { if (x.marks === null || x.marks === undefined) return ''; const max = Number(x.max_marks), cls = x.own && x.group_ref === OWN, of = ts.filter((t) => t.max === max && (cls ? t.level === x.group_name : t.ref === x.group_ref && !t.classOnly));
    const bands = cls && x.bands ? x.bands : (of.find((t) => t.shift && t.shift === x.learner_meta.Shift) ?? of.find((t) => !t.shift))?.bands; return bands ? gradeOf(Number(x.marks), bands, cls) : ''; }; }
  const event = (tx: Tx, a: Actor, entity: string, id: string, action: string, data: unknown = null) =>
    tx.q('insert into mathscan.events(tenant_id, entity, entity_id, action, actor_id, actor_name, data) values ($1,$2,$3,$4,$5,$6,$7)', [a.tenantId, entity, id, action, a.userId, a.name, JSON.stringify(data)]);

  const tell = (a: Actor, n: Parameters<NonNullable<MathScanHost['notify']>>[1]) => host.notify?.(a, n).catch((e) => console.error('[mathscan] notify', e));
  async function exam(tx: Tx, a: Actor, id: string, lock = false): Promise<ExamRow> {
    const e = await tx.one<ExamRow>(`select * from mathscan.exams e where id=$1 and deleted_at is null and ${HIDE} ${lock ? 'for update' : ''}`, [id]);
    if (!e) throw notFound('Exam');
    return { ...e, settings: { ...DEFAULT_SETTINGS, ...e.settings } };
  }
  const questions = (tx: Tx, examId: string) => tx.q<Question & { id: string }>('select id, no, prompt, lines, answer, marks, hand from mathscan.questions where exam_id=$1 order by no', [examId]);
  async function draft(tx: Tx, a: Actor, id: string) {
    const e = await exam(tx, a, id, true);
    if (e.status !== 'draft') throw new Problem(409, 'published', e.own ? 'The questions of a printed paper cannot be changed. Correct single answers instead.' : 'This exam is published. Unpublish it to change questions.');
    return e;
  }
  async function group(a: Actor, ref: string) {
    const g = (await host.listGroups(a)).find((x) => x.ref === ref);
    if (!g) throw new Problem(422, 'bad_group', 'Choose a level from the list.');
    return g;
  }

  async function replaceQuestions(tx: Tx, a: Actor, examId: string, list: z.infer<typeof QuestionIn>[]) {
    if (list.length > 300) throw new Problem(422, 'too_many', 'An exam can have at most 300 questions.');
    await tx.q('delete from mathscan.questions where exam_id=$1', [examId]);
    await tx.q(`insert into mathscan.questions(tenant_id, exam_id, no, prompt, lines, answer, marks)
      select $1, $2, x.no, x.prompt, x.lines, x.answer, x.marks from jsonb_to_recordset($3::jsonb) as x(no int, prompt text, lines jsonb, answer text, marks numeric)`,
      [a.tenantId, examId, JSON.stringify(list.map((q, i) => ({ ...q, no: i + 1 })))]);
    await tx.q('update mathscan.exams set updated_at=now() where id=$1', [examId]);
  }

  /** One sheet record per student and paper. Printing again, or finding the student by name, gives the same one back. */
  const issue = (tx: Tx, a: Actor, examId: string, learners: Learner[]) => tx.q<SheetRow>(`insert into mathscan.sheets(tenant_id, exam_id, token, learner_ref, learner_name, learner_code, learner_meta)
      select $1, $2, x.token, x.ref, x.name, x.code, x.meta from jsonb_to_recordset($3::jsonb) as x(token text, ref text, name text, code text, meta jsonb)
      on conflict (exam_id, learner_ref, sitting) do update set learner_name=excluded.learner_name, learner_code=excluded.learner_code, learner_meta=excluded.learner_meta returning *`,
    [a.tenantId, examId, JSON.stringify(learners.map((l) => ({ ...l, token: randomBytes(9).toString('base64url') })))]);

  // ---- exams ----
  const exams = {
    list: (a: Actor) => view(a, (tx) => tx.q(`select e.id, e.title, e.kind, e.group_name, e.status, e.created_at, e.own, e.cadence,
        (select count(*)::int from mathscan.questions q where q.exam_id=e.id) as questions, (select coalesce(sum(marks),0) from mathscan.questions q where q.exam_id=e.id) as marks,
        count(s.id)::int as sheets, count(*) filter (where s.status='finalized')::int as finalized, count(*) filter (where s.status in ('review','ready'))::int as waiting
      from mathscan.exams e left join mathscan.sheets s on s.exam_id=e.id where e.deleted_at is null and ${HIDE} group by e.id order by e.created_at desc`)),
    async create(a: Actor, input: z.infer<typeof ExamIn>) {
      const g = await group(a, input.groupRef);
      return run(a, async (tx) => {
        const e = await tx.one('insert into mathscan.exams(tenant_id, title, kind, group_ref, group_name, settings, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id',
          [a.tenantId, input.title, input.kind, g.ref, g.name, { ...DEFAULT_SETTINGS, ...input.settings }, a.userId]);
        await event(tx, a, 'exam', e.id, 'created'); return e;
      });
    },
    async get(a: Actor, id: string) {
      const groups = await host.listGroups(a), ts = await host.gradeTables?.(a) ?? [];
      return view(a, async (tx) => { const e = await exam(tx, a, id); return { ...e, levelBands: e.own ? ts.filter((t) => t.level === e.group_name && !t.shift).map((t) => ({ max: t.max, bands: t.bands })) : undefined, layout: undefined, blank_token: undefined, used: !!await tx.one('select 1 from mathscan.sheets where exam_id=$1 limit 1', [id]), pages: e.layout?.pages ?? null, groupMaxMarks: groups.find((g) => g.ref === e.group_ref)?.maxMarks ?? null, questions: await questions(tx, id) }; });
    },
    async update(a: Actor, id: string, input: z.infer<typeof ExamIn>) {
      const g = await group(a, input.groupRef);
      await run(a, async (tx) => { const e = await draft(tx, a, id); await tx.q('update mathscan.exams set title=$2, kind=$3, group_ref=$4, group_name=$5, settings=$6, updated_at=now() where id=$1', [id, input.title, input.kind, g.ref, g.name, { ...e.settings, ...input.settings }]); });
    },
    remove: (a: Actor, id: string) => run(a, async (tx) => { await draft(tx, a, id); await tx.q('update mathscan.exams set deleted_at=now() where id=$1', [id]); await event(tx, a, 'exam', id, 'deleted'); }),
    setQuestions: (a: Actor, id: string, list: z.infer<typeof QuestionIn>[]) => run(a, async (tx) => { await draft(tx, a, id); await replaceQuestions(tx, a, id, list); }),
    generate: (a: Actor, id: string, spec: z.infer<typeof GenerateIn>) => run(a, async (tx) => {
      await draft(tx, a, id);
      const old = spec.append ? await questions(tx, id) : [], made = generate({ ...spec, seed: spec.seed ?? randomBytes(4).readUInt32LE() }, old.length + 1);
      await replaceQuestions(tx, a, id, [...old, ...made]);
      const e = await exam(tx, a, id), longest = Math.max(...made.map((q) => q.answer.replace('-', '').length)), boxes = Math.min(10, longest); // the answer boxes grow with the answers
      if (boxes > e.settings.digits) await tx.q('update mathscan.exams set settings=$2 where id=$1', [id, { ...e.settings, digits: boxes }]);
      return { added: made.length, boxes: Math.max(boxes, e.settings.digits) };
    }),
    async importQuestions(a: Actor, id: string, filename: string, data: Uint8Array) {
      const rows = await readSheet(filename, data, 3).catch(() => { throw new Problem(422, 'bad_file', 'The file cannot be read. Save it as Excel (.xlsx) or CSV.'); });
      if (/question/i.test(rows[0]?.[0] ?? '')) rows.shift();
      const bad: string[] = [], list = rows.filter((r) => r.some((c) => c?.trim())).map((r, i) => {
        const p = QuestionIn.safeParse({ prompt: r[0] ?? '', answer: r[1] ?? '', marks: Number(r[2] || 1) });
        if (!p.success || canonical(r[1]) === null) { bad.push(`row ${i + 2}`); return null; }
        const terms = p.data.prompt.replace(/[−–]/g, '-').replace(/\s/g, ''); // "12+5-3" can also print as a column
        return { ...p.data, lines: /^\d+([+-]\d+)+$/.test(terms) ? terms.match(/^\d+|[+-]\d+/g)!.map((t) => t.replace('+', '')) : null };
      });
      if (bad.length) throw new Problem(422, 'bad_rows', `Question, answer (a number) and marks are needed. Check ${bad.slice(0, 8).join(', ')}${bad.length > 8 ? ' and more' : ''}.`);
      await run(a, async (tx) => { await draft(tx, a, id); await replaceQuestions(tx, a, id, list as any); }); return { added: list.length };
    },
    async publish(a: Actor, id: string) {
      const pre = await run(a, (tx) => exam(tx, a, id)), g = await group(a, pre.group_ref);
      return run(a, async (tx) => {
        const e = await draft(tx, a, id), qs = await questions(tx, id), s = e.settings;
        if (!qs.length) throw new Problem(422, 'no_questions', 'Add questions before publishing.');
        const bad = qs.filter((q) => !fitsBoxes(q.answer, s));
        if (bad.length) throw new Problem(422, 'answers_dont_fit', `These answers do not fit the answer boxes: question ${bad.slice(0, 10).map((q) => `${q.no} (${q.answer})`).join(', ')}. Change the number of boxes or the answers.`);
        if (s.format === 'vertical' && qs.some((q) => !q.lines?.length)) throw new Problem(422, 'not_vertical', 'Column format needs every question to be a column sum. Use the row format for this paper.');
        const sum = Math.round(qs.reduce((t, q) => t + q.marks, 0) * 100) / 100;
        if (g.maxMarks !== undefined && g.maxMarks !== sum) throw new Problem(422, 'marks_mismatch', `Question marks add up to ${sum}, but ${g.name} is out of ${g.maxMarks}. Change the marks here or the maximum for the level.`);
        let layout: Layout; try { layout = place(qs, s).layout; } catch (x: any) { throw new Problem(422, 'layout', x.message); }
        await tx.q(`update mathscan.exams set status='published', layout=$2, blank_token=$3, updated_at=now() where id=$1`, [id, layout, randomBytes(9).toString('base64url')]); await event(tx, a, 'exam', id, 'published');
        return { pages: layout.pages };
      });
    },
    unpublish: (a: Actor, id: string) => run(a, async (tx) => {
      if ((await exam(tx, a, id, true)).own) throw new Problem(409, 'own', 'This is your own printed paper. Remove it instead.');
      const n = await tx.one(`select count(*)::int as n from mathscan.scan_pages p join mathscan.sheets s on s.id=p.sheet_id where s.exam_id=$1`, [id]);
      if (n.n) throw new Problem(409, 'has_scans', 'Sheets have already been scanned for this exam. Correct an answer key instead.');
      // Printed sheets no longer match once the paper can change, so their codes are cancelled.
      await tx.q('delete from mathscan.sheets where exam_id=$1', [id]);
      await tx.q(`update mathscan.exams set status='draft', layout=null, blank_token=null where id=$1`, [id]); await event(tx, a, 'exam', id, 'unpublished');
    }),
    /** Fix a wrong answer key after scanning. Every scanned sheet is marked again. */
    async correctKey(a: Actor, id: string, no: number, answer: string) {
      const finals = await run(a, async (tx) => {
        const e = await exam(tx, a, id, true), q = (await questions(tx, id)).find((x) => x.no === no); if (!q || q.hand) throw notFound('Question');
        if (!fitsBoxes(answer, e.settings)) throw new Problem(422, 'answers_dont_fit', 'That answer does not fit the answer boxes.');
        await tx.q('update mathscan.questions set answer=$2 where id=$1', [q.id, canonical(answer)]); await event(tx, a, 'exam', id, 'key_corrected', { no, from: q.answer, to: answer });
        for (const x of await tx.q(`select id, final_value, state from mathscan.answers where question_id=$1 and state<>'review'`, [q.id])) {
          const v = evaluate(answer, x.final_value, q.marks, e.settings.negativeMark, x.state === 'unreadable'); await tx.q('update mathscan.answers set verdict=$2, marks=$3 where id=$1', [x.id, v.verdict, v.marks]);
        }
        return (await tx.q(`select id from mathscan.sheets where exam_id=$1 and status='finalized'`, [id])).map((x) => x.id as string);
      });
      for (const s of finals) await finalize(a, s, { again: true });
      return { remarked: finals.length };
    },
    async learners(a: Actor, id: string) {
      const e = await run(a, (tx) => exam(tx, a, id)); if (e.own) return []; const learners = await host.listLearners(a, e.group_ref);
      const have = new Map((await run(a, (tx) => tx.q('select id, learner_ref, status from mathscan.sheets where exam_id=$1', [id]))).map((s) => [s.learner_ref, s]));
      return learners.map((l) => ({ ...l, sheetId: have.get(l.ref)?.id ?? null, status: have.get(l.ref)?.status ?? 'none' }));
    },
    async sheets(a: Actor, id: string, refs: string[] | null, where: Record<string, string> = {}, style: PrintStyle = 'named', paper: Paper = 'a4') {
      const e = await run(a, async (tx) => { const e = await exam(tx, a, id, true); if (e.status === 'published' && !e.blank_token) { e.blank_token = randomBytes(9).toString('base64url'); await tx.q('update mathscan.exams set blank_token=$2 where id=$1', [id, e.blank_token]); } return e; }); if (e.own) throw new Problem(409, 'own', 'This paper is already printed.'); if (e.status !== 'published') throw new Problem(409, 'not_published', 'Publish the exam before printing sheets.');
      if (style === 'plain') return sheetsPdf(a.tenantName, e, await run(a, (tx) => questions(tx, id)), [], style, paper);
      const learners = (await host.listLearners(a, e.group_ref)).filter((l) => (!refs || refs.includes(l.ref)) && Object.entries(where).every(([k, v]) => l.meta[k] === v)); if (!learners.length) throw new Problem(422, 'no_learners', 'There are no students to print for.');
      if (learners.length > 1000) throw new Problem(422, 'too_many', 'Print at most 1,000 students at a time.');
      const { rows, qs } = await run(a, async (tx) => {
        const e = await exam(tx, a, id, true); if (e.status !== 'published') throw new Problem(409, 'not_published', 'Publish the exam before printing sheets.');
        const rows = await issue(tx, a, id, learners);
        await event(tx, a, 'exam', id, 'sheets_printed', { count: rows.length }); return { rows, qs: await questions(tx, id) };
      });
      const order = new Map(learners.map((l, i) => [l.ref, i])); rows.sort((x, y) => order.get(x.learner_ref)! - order.get(y.learner_ref)!);
      return sheetsPdf(a.tenantName, e, qs, rows, style);
    },
  };

  // ---- scanning ----
  const MAX = 25 * 1024 * 1024;
  function sniff(d: Uint8Array) {
    const h = Buffer.from(d.subarray(0, 12)).toString('latin1');
    return h.startsWith('%PDF') ? 'pdf' : h.startsWith('\xff\xd8\xff') ? 'jpg' : h.startsWith('\x89PNG') ? 'png' : h.startsWith('RIFF') && h.slice(8) === 'WEBP' ? 'webp' : null;
  }
  async function enqueue(a: Actor, filename: string, clientId: string, data: Uint8Array, ext: string, student: string | null, retake: boolean, hidden: string[], batch: string | null) {
    const have = await run(a, (tx) => tx.one('select id from mathscan.scan_pages where client_id=$1', [clientId])); if (have) return have.id as string;
    const key = `${a.tenantId}/${new Date().toISOString().slice(0, 10)}/${randomBytes(12).toString('hex')}.${ext}`;
    await storage.put(key, data);
    return run(a, async (tx) => (await tx.one(`insert into mathscan.scan_pages(tenant_id, filename, client_id, original_key, created_by, created_by_name, student_sheet, retake, hidden_groups, batch, scope) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      on conflict (tenant_id, client_id) do update set filename=excluded.filename returning id`, [a.tenantId, filename.slice(0, 120), clientId, key, a.userId, a.name, student, retake, hidden, batch, a.scope ?? null])).id as string);
  }
  const busy = new Set<string>();
  const again = new Set<string>();
  /** Works through this tenant's queue. SKIP LOCKED lets several servers share it; a crashed job is picked up again after 3 minutes. */
  async function processQueue(a: Actor) {
    const lane = `${a.tenantId}/${a.scope ?? ''}`; /* a teacher's request only sees that centre's pages */ if (busy.has(lane)) { again.add(lane); return; }
    busy.add(lane);
    try {
      do {
        again.delete(lane);
        for (;;) {
          const jobs = await run(a, (tx) => tx.q(`update mathscan.scan_pages set status='processing', attempts=attempts+1, locked_at=now() where id in (
            select id from mathscan.scan_pages where status='queued' or (status='processing' and locked_at < now() - interval '3 minutes') order by created_at limit 3 for update skip locked) returning *`));
          if (!jobs.length) break;
          const outage = (await Promise.all(jobs.map((j) => processPage(a, j)))).some((r) => r === 'outage');
          if (outage) return; // service is down: pages stay queued, the next poll tries again
        }
      } while (again.has(lane));
    } finally { busy.delete(lane); }
  }
  async function processPage(a: Actor, p: any): Promise<'ok' | 'outage'> {
    const over = !!p.raw_response?.replace; // the person said yes: this scan takes the place of the earlier one
    const fail = (code: string, msg: string, sheet?: string) => run(a, (tx) => tx.q(`update mathscan.scan_pages set status='failed', error_code=$2, error=$3, student_sheet=coalesce($4, student_sheet), processed_at=now() where id=$1`, [p.id, code, msg, sheet ?? null])).then(() => tell(a, { kind: 'scan_failed', title: 'A scanned page needs attention', body: `${p.filename}: ${msg}`, path: 'scan', groupRef: group, userId: p.created_by }));
    let group: string | undefined; try {
      let flat: Uint8Array, target: { token: string; page: number } | null = null, plain = false, sharp = p.sharpness, corners = p.corners as number;
      if (p.flat_key && p.sheet_id) { // assigned by hand after an unreadable QR
        flat = await storage.get(p.flat_key); const s = await run(a, (tx) => tx.one('select token from mathscan.sheets where id=$1', [p.sheet_id])); target = { token: s.token, page: p.page_no };
      } else {
        const original = await storage.get(p.original_key), loc = await ocr.locate(original).catch((e) => { if (e instanceof PageProblem && e.code === 'corners_missing') return null; throw e; }); if (!loc) return await ownPage(a, p, original, fail, (g) => { group = g; }); flat = loc.image; sharp = loc.sharpness; corners = loc.corners ?? 4;
        const key = p.original_key.replace(/\.\w+$/, '.flat.jpg'); await storage.put(key, flat);
        await run(a, (tx) => tx.q('update mathscan.scan_pages set flat_key=$2, sharpness=$3, corners=$4 where id=$1', [p.id, key, sharp, corners]));
        const code = parseCode(loc.qr); if (!code) { await fail('qr_unreadable', 'The QR code could not be read. Choose the student by hand or scan again.'); return 'ok'; }
        if (code.kind === 'student') { await fail('student_page', `This is the student page of ${code.name}, not an answer sheet. Use Open camera: it reads the student page by itself.`); return 'ok'; }
        if (code.kind === 'plain') { plain = true; // a sheet without a name belongs to the student page scanned before it
          const { e, s } = await run(a, async (tx) => { await tx.q('update mathscan.scan_pages set page_no=$2 where id=$1', [p.id, code.page]); return { e: await tx.one<ExamRow>(`select * from mathscan.exams where blank_token=$1 and status='published' and deleted_at is null`, [code.token]), s: p.student_sheet ? await tx.one<SheetRow>('select * from mathscan.sheets where id=$1', [p.student_sheet]) : undefined }; });
          group = e?.group_ref; if (!e || p.hidden_groups.includes(group)) { await fail('unknown_sheet', 'This sheet does not belong to a published exam here. It may have been printed before the paper was changed.'); return 'ok'; }
          if (!s) { await fail('no_student', 'This sheet has no name on it. Scan the student page first, or choose the student.'); return 'ok'; }
          if (s.exam_id !== e.id) { await fail('wrong_exam', `This answer sheet is for ${e.title}, but the student page of ${s.learner_name} is for another paper.`); return 'ok'; }
          target = { token: s.token, page: code.page };
        } else target = code;
      }
      const found = await run(a, async (tx) => {
        const sheet = await tx.one<SheetRow>('select * from mathscan.sheets where token=$1', [target!.token]); if (!sheet) return null;
        const e = await exam(tx, a, sheet.exam_id); return { sheet, e, qs: await questions(tx, e.id) };
      });
      group = found?.e.group_ref; if (!found || p.hidden_groups.includes(group) || found.e.status !== 'published' || target.page >= found.e.layout!.pages) { await fail('unknown_sheet', 'This sheet does not belong to a published exam here. It may have been printed before the paper was changed.'); return 'ok'; }
      if (found.sheet.status === 'finalized' && !over) { await fail('already_final', `${found.sheet.learner_name} already has a result for ${found.e.title}.`, found.sheet.id); return 'ok'; }
      const regions = found.e.layout!.regions.filter((r) => r.page === target!.page), readings = await ocr.read(flat, regions, corners);
      const byNo = new Map(found.qs.map((q) => [q.no, q])), got = new Map(readings.map((r) => [r.no, r]));
      const status = await run(a, async (tx) => {
        const s = await tx.one<SheetRow>('select * from mathscan.sheets where id=$1 for update', [found.sheet.id]);
        if (s!.status === 'finalized') { if (!over) throw new PageProblem('already_final', `${s!.learner_name} already has a result for ${found.e.title}.`, s!.id); await tx.q('delete from mathscan.results where sheet_id=$1', [s!.id]); } // the first page of the new copy was quicker
        if (plain && !p.retake && await tx.one(`select 1 from mathscan.scan_pages where sheet_id=$1 and page_no=$2 and id<>$3 and status='done'`, [s!.id, target!.page, p.id])) throw new PageProblem('page_taken', `Page ${target!.page + 1} of ${s!.learner_name} was already scanned. If this sheet belongs to the next student, choose that student.`, s!.id);
        await tx.q(`update mathscan.scan_pages set status='replaced' where sheet_id=$1 and page_no=$2 and id<>$3 and status='done'`, [s!.id, target!.page, p.id]);
        await tx.q(`update mathscan.scan_pages set status='done', sheet_id=$2, page_no=$3, raw_response=$4, error=null, error_code=null, processed_at=now() where id=$1`, [p.id, s!.id, target!.page, JSON.stringify(readings)]);
        for (const region of regions) {
          const q = byNo.get(region.no)!, r = got.get(region.no); if (!r) throw new Error(`no reading for question ${region.no}`);
          const value = r.blank ? null : (canonical(r.candidates[0]?.value) ?? null), clear = classify(r, found.e.settings.autoAccept), state = clear === 'auto' && found.e.settings.checkWrong && value !== null && canonical(q.answer) !== value ? 'review' : clear;
          const v = state === 'auto' ? evaluate(q.answer, value, q.marks, found.e.settings.negativeMark) : { verdict: 'pending' as Verdict, marks: 0 };
          await tx.q(`insert into mathscan.answers(tenant_id, sheet_id, question_id, page_id, read_value, candidates, confidence, flags, state, final_value, verdict, marks) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
            on conflict (sheet_id, question_id) do update set page_id=excluded.page_id, read_value=excluded.read_value, candidates=excluded.candidates, confidence=excluded.confidence, flags=excluded.flags, state=excluded.state, final_value=excluded.final_value, verdict=excluded.verdict, marks=excluded.marks, reviewed_by=null, reviewed_at=null`,
            [a.tenantId, s!.id, q.id, p.id, value, JSON.stringify(r.candidates), r.confidence, r.flags, state, state === 'auto' ? value : null, v.verdict, v.marks]);
        }
        await event(tx, a, 'sheet', s!.id, 'page_read', { page: target!.page, scan: p.id });
        return refresh(tx, s!.id);
      });
      if (status === 'ready' && found.e.settings.autoFinalize) await finalize(a, found.sheet.id);
      if (status === 'review') await tell(a, { kind: 'review', title: 'Answers to check', body: `${found.sheet.learner_name} (${found.sheet.learner_code}), ${found.e.title}: some answers were not clear.`, path: 'review', groupRef: found.e.group_ref });
      return 'ok';
    } catch (e: any) {
      if (e instanceof PageProblem) { await fail(e.code, e.message, e.sheet); return 'ok'; }
      const down = e instanceof TypeError || e?.name === 'TimeoutError'; // fetch could not reach the service
      if (!down && p.attempts >= 3) { console.error('[mathscan] page failed', p.id, e); await fail('processing_error', 'This page could not be processed. Try again.'); return 'ok'; }
      await run(a, (tx) => tx.q(`update mathscan.scan_pages set status='queued', locked_at=null, attempts=attempts-$2, error=$3 where id=$1`, [p.id, down ? 1 : 0, down ? 'Waiting for the reading service' : null]));
      return down ? 'outage' : 'ok';
    }
  }
  /** Sheet status is derived in this one place. */
  async function refresh(tx: Tx, sheetId: string) {
    const c = await tx.one(`select (select count(*)::int from mathscan.questions q where q.exam_id=s.exam_id) as need, (select coalesce((e.settings->>'full')::numeric, 0) > (select coalesce(sum(q.marks), 0) from mathscan.questions q where q.exam_id=e.id) from mathscan.exams e where e.id=s.exam_id) as more, count(x.id)::int as have, count(*) filter (where x.state='review')::int as open from mathscan.sheets s left join mathscan.answers x on x.sheet_id=s.id where s.id=$1 group by s.id`, [sheetId]);
    const status = c.have === 0 ? 'issued' : c.open ? 'review' : c.have < c.need || c.more /* the other pages of a championship paper are not set up yet */ ? 'partial' : 'ready';
    await tx.q('update mathscan.sheets set status=$2, updated_at=now() where id=$1', [sheetId, status]); return status;
  }

  const scans = {
    async upload(a: Actor, files: { name: string; data: Uint8Array; clientId: string }[], opts: { student?: string | null; retake?: boolean; batch?: string | null; heldOn?: string | null } = {}) {
      const ids: string[] = [], hidden = await host.hiddenGroups?.(a) ?? [], student = opts.student ? (await view(a, (tx) => tx.one(`select s.id from mathscan.sheets s join mathscan.exams e on e.id=s.exam_id where s.token=$1 and ${HIDE}`, [opts.student])))?.id as string | undefined ?? null : null; // an unknown student page ends as "no_student", so the picture is never lost
      const batch = opts.batch ?? null; if (batch) await openBatch(a, batch, opts.heldOn ?? today(), opts.student ?? null);
      for (const f of files) {
        const kind = sniff(f.data); if (!kind) throw new Problem(422, 'bad_type', `${f.name}: use a JPG, PNG, WebP or PDF file.`);
        if (f.data.length > MAX) throw new Problem(413, 'too_large', `${f.name} is larger than 25 MB.`);
        if (kind !== 'pdf') { ids.push(await enqueue(a, f.name, f.clientId, f.data, kind, student, !!opts.retake, hidden, batch)); continue; }
        try { for (let p = 0, n = 1; p < n; p++) { const r = await ocr.split(f.data, p); n = r.pages; ids.push(await enqueue(a, n > 1 ? `${f.name} p${p + 1}` : f.name, `${f.clientId}:${p}`, r.image, 'jpg', student, false, hidden, batch)); } }
        catch (e) { if (e instanceof PageProblem) throw new Problem(422, e.code, `${f.name}: ${e.message}`); throw new Problem(503, 'ocr_down', 'The reading service is not running, so PDFs cannot be opened. Photos can still be uploaded.'); }
      }
      return { ids };
    },
    list: async (a: Actor, limit = 60) => { const grade = await grader(a), r = await view(a, async (tx) => ({
      counts: await tx.one(`select count(*) filter (where status in ('queued','processing'))::int as working, count(*) filter (where status='failed')::int as failed from mathscan.scan_pages`),
      items: await tx.q(`select p.id, p.filename, p.status, p.error, p.error_code, p.page_no, p.created_at, p.created_by_name, p.flat_key is not null as flat, (select t.learner_name from mathscan.sheets t where t.id=p.student_sheet) as student_name, p.student_sheet, s.id as sheet_id, s.learner_name, s.learner_code, s.status as sheet_status, e.title as exam_title, e.group_ref, e.group_name, e.settings->'bands' as bands, p.batch, e.own, s.named, s.held_on::text, s.learner_meta,
        (select count(*)::int from mathscan.answers x where x.page_id=p.id and x.state='review') as to_check, case when e.own then (select count(*)::int from mathscan.answers x where x.sheet_id=s.id) end as have, case when e.own then (select count(*)::int from mathscan.questions q where q.exam_id=e.id) end as need, r.marks, r.max_marks, r.delivery, r.delivery_error,
        case when p.status='failed' and p.error_code in ('already_final','page_taken') then (select jsonb_build_object('id', t.id, 'name', t.learner_name, 'code', t.learner_code, 'exam', x.title, 'marks', o.marks, 'max', o.max_marks) from mathscan.sheets t join mathscan.exams x on x.id=t.exam_id left join mathscan.results o on o.sheet_id=t.id where t.id=p.student_sheet) end as there
        from mathscan.scan_pages p left join mathscan.sheets s on s.id=p.sheet_id left join mathscan.exams e on e.id=s.exam_id left join mathscan.results r on r.sheet_id=s.id where p.status<>'replaced' and (e.id is null or ${HIDE}) order by p.created_at desc limit $1`, [limit]) })); return { ...r, items: r.items.map(({ bands, group_ref, group_name, ...p }: any) => ({ ...p, grade: grade({ ...p, bands, group_ref, group_name, learner_meta: p.learner_meta ?? {} }) })) }; },
    retry: (a: Actor, id: string) => run(a, async (tx) => { const r = await tx.q(`update mathscan.scan_pages set status='queued', attempts=0, error=null, error_code=null where id=$1 and status='failed' returning id`, [id]); if (!r.length) throw notFound('Failed scan'); }),
    /** The student already has a result and the person chose the new scan: every waiting page of it takes the place of the old one. */
    async replace(a: Actor, id: string) {
      const p = await run(a, (tx) => tx.one(`select p.student_sheet as sheet, s.status from mathscan.scan_pages p join mathscan.sheets s on s.id=p.student_sheet where p.id=$1 and p.status='failed' and p.error_code in ('already_final','page_taken')`, [id])); if (!p) throw notFound('Failed scan');
      if (p.status === 'finalized') await sheets.reopen(a, p.sheet); // takes the marks back first, and refuses when they are published
      await run(a, async (tx) => { await tx.q(`update mathscan.scan_pages set status='queued', attempts=0, error=null, error_code=null, retake=true, raw_response=coalesce(raw_response, '{}'::jsonb) || '{"replace":true}'::jsonb where student_sheet=$1 and status='failed' and error_code in ('already_final','page_taken')`, [p.sheet]); await event(tx, a, 'sheet', p.sheet, 'replaced_by_scan', { scan: id }); });
    },
    /** Pictures of the next student that were taken before Stop: they become a copy of their own. */
    next: (a: Actor, id: string, batch: string) => run(a, async (tx) => {
      const p = await tx.one(`select p.batch, b.held_on::text as day, b.scope from mathscan.scan_pages p join mathscan.batches b on b.id=p.batch where p.id=$1 and p.status='failed' and p.error_code='other_student'`, [id]); if (!p) throw notFound('Failed scan');
      await tx.q('insert into mathscan.batches(id, tenant_id, scope, held_on, created_by) values ($1,$2,$3,$4,$5) on conflict do nothing', [batch, a.tenantId, p.scope, p.day, a.userId]); if (!await tx.one('select 1 from mathscan.batches where id=$1', [batch])) throw notFound('Copy');
      await tx.q(`update mathscan.scan_pages set batch=$2, status='queued', attempts=0, error=null, error_code=null where batch=$1 and status='failed' and error_code='other_student'`, [p.batch, batch]);
    }),
    /** QR unreadable: the examiner says whose page it is. */
    assign: (a: Actor, id: string, sheetId: string, page: number) => run(a, async (tx) => {
      const s = await tx.one('select s.id, e.layout from mathscan.sheets s join mathscan.exams e on e.id=s.exam_id where s.id=$1', [sheetId]); if (!s || page < 0 || page >= (s.layout?.pages ?? 0)) throw notFound('Sheet page');
      const r = await tx.q(`update mathscan.scan_pages set status='queued', attempts=0, error=null, error_code=null, sheet_id=$2, page_no=$3 where id=$1 and status='failed' and flat_key is not null returning id`, [id, sheetId, page]); if (!r.length) throw notFound('Failed scan');
      await event(tx, a, 'sheet', sheetId, 'page_assigned', { scan: id, page });
    }),
    async discard(a: Actor, id: string) {
      const r = await run(a, (tx) => tx.one(`delete from mathscan.scan_pages where id=$1 and status='failed' and not exists (select 1 from mathscan.answers x where x.page_id=$1) returning original_key, flat_key`, [id]));
      if (!r) throw notFound('Failed scan'); await storage.delete(r.original_key); if (r.flat_key) await storage.delete(r.flat_key);
    },
    async image(a: Actor, id: string) { const r = await run(a, (tx) => tx.one('select flat_key, original_key from mathscan.scan_pages where id=$1', [id])); if (!r) throw notFound('Scan'); return storage.get(r.flat_key ?? r.original_key); },
  };

  // ---- review and results ----
  const answerSql = `select x.id, x.sheet_id, x.page_id, x.read_value, x.candidates, x.confidence, x.flags, x.state, x.final_value, x.verdict, x.marks, x.reviewed_by, q.no, q.prompt, q.answer as expected, q.marks as max, s.learner_name, s.learner_code, s.status as sheet_status, e.title as exam_title, e.id as exam_id,
      coalesce(x.region, (select r from jsonb_array_elements(e.layout->'regions') r where (r->>'no')::int=q.no)) as region, q.hand, s.named
    from mathscan.answers x join mathscan.questions q on q.id=x.question_id join mathscan.sheets s on s.id=x.sheet_id join mathscan.exams e on e.id=s.exam_id`;

  /** Any final result goes to the host; a failed delivery is kept and can be retried without marking again. */
  async function deliver(a: Actor, sheetId: string, overwrite = false) {
    const r = await run(a, (tx) => tx.one(`select r.*, s.learner_ref, s.learner_name, s.learner_code, e.title, e.group_ref, e.own from mathscan.results r join mathscan.sheets s on s.id=r.sheet_id join mathscan.exams e on e.id=r.exam_id where r.sheet_id=$1`, [sheetId])); if (!r) throw notFound('Result');
    let error: string | null = null;
    try { if (!r.own || r.group_ref !== OWN) await host.onResult(a, { // a class copy stays here: it never touches championship marks
      sheetId, examId: r.exam_id, examTitle: r.title, learnerRef: r.learner_ref, groupRef: r.group_ref, marks: r.marks, maxMarks: r.max_marks, correct: r.correct, wrong: r.wrong, blank: r.blank, accuracy: r.accuracy, finalizedBy: r.finalized_by }, { overwrite }); }
    catch (e: any) { error = String(e?.message ?? e).slice(0, 300); }
    await run(a, async (tx) => { await tx.q('update mathscan.results set delivery=$2, delivery_error=$3, delivered_at=case when $3::text is null then now() end where sheet_id=$1', [sheetId, error ? 'failed' : 'delivered', error]); await event(tx, a, 'sheet', sheetId, error ? 'delivery_failed' : 'delivered', { error, overwrite }); });
    if (error) await tell(a, { kind: 'undelivered', title: 'Marks could not be saved to results', body: `${r.learner_name} (${r.learner_code}): ${error}`, path: `sheets/${sheetId}`, groupRef: r.group_ref });
    return { delivered: !error, error };
  }
  async function finalize(a: Actor, sheetId: string, o: { again?: boolean } = {}) {
    await run(a, async (tx) => {
      const s = await tx.one<SheetRow>('select * from mathscan.sheets where id=$1 for update', [sheetId]); if (!s) throw notFound('Sheet');
      if (!s.named) throw new Problem(409, 'no_name', 'Say first whose copy this is.');
      if (s.status !== 'ready' && !(o.again && s.status === 'finalized')) throw new Problem(409, 'not_ready', s.status === 'finalized' ? 'This result is already final.' : 'Check every answer and scan every page before making the result final.');
      const rows = await tx.q('select x.verdict, x.marks, q.marks as max from mathscan.answers x join mathscan.questions q on q.id=x.question_id where x.sheet_id=$1', [sheetId]), t = total(rows, rows.reduce((n, r) => n + r.max, 0));
      await tx.q(`insert into mathscan.results(sheet_id, tenant_id, exam_id, correct, wrong, blank, unreadable, marks, max_marks, accuracy, finalized_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        on conflict (sheet_id) do update set correct=excluded.correct, wrong=excluded.wrong, blank=excluded.blank, unreadable=excluded.unreadable, marks=excluded.marks, max_marks=excluded.max_marks, accuracy=excluded.accuracy, finalized_by=excluded.finalized_by, finalized_at=now(), delivery='pending', delivery_error=null`,
        [sheetId, a.tenantId, s.exam_id, t.correct, t.wrong, t.blank, t.unreadable, t.marks, t.maxMarks, t.accuracy, a.name]);
      await tx.q(`update mathscan.sheets set status='finalized', updated_at=now() where id=$1`, [sheetId]); await event(tx, a, 'sheet', sheetId, 'finalized', t);
    });
    return deliver(a, sheetId);
  }

  const review = {
    queue: (a: Actor, examId: string | null) => view(a, async (tx) => ({ total: (await tx.one(`select count(*)::int as n from mathscan.answers x join mathscan.sheets s on s.id=x.sheet_id join mathscan.exams e on e.id=s.exam_id where ${HIDE} and x.state='review' and ($1::uuid is null or s.exam_id=$1)`, [examId])).n,
      items: await tx.q(`${answerSql} where ${HIDE} and x.state='review' and ($1::uuid is null or e.id=$1) order by s.updated_at, s.id, q.no limit 100`, [examId]) })),
    async decide(a: Actor, id: string, action: 'confirm' | 'edit' | 'unreadable', value: string | null) {
      const r = await run(a, async (tx) => {
        const x = await tx.one(`select x.*, q.answer, q.marks as max, q.hand, e.settings, s.named from mathscan.answers x join mathscan.questions q on q.id=x.question_id join mathscan.sheets s on s.id=x.sheet_id join mathscan.exams e on e.id=s.exam_id where x.id=$1 for update of x, s`, [id]); if (!x) throw notFound('Answer');
        const sheet = await tx.one<SheetRow>('select * from mathscan.sheets where id=$1', [x.sheet_id]); if (sheet!.status === 'finalized') throw new Problem(409, 'final', 'This result is final. Reopen it to change answers.');
        const final = action === 'edit' ? (value?.trim() ? canonical(value) : null) : action === 'confirm' ? x.read_value : null;
        if (action === 'edit' && value?.trim() && final === null) throw new Problem(422, 'not_a_number', 'Enter a number, or leave it empty for no answer.');
        if (x.hand && (action !== 'edit' || final === null || !(Number(final) >= 0 && Number(final) <= x.max))) throw new Problem(422, 'bad_marks', `Give marks from 0 to ${x.max}.`);
        const v = x.hand ? { verdict: 'marked' as Verdict, marks: Number(final) } : evaluate(x.answer, final, x.max, x.settings.negativeMark ?? 0, action === 'unreadable'), state = action === 'confirm' ? 'confirmed' : action === 'edit' ? 'edited' : 'unreadable';
        await tx.q('update mathscan.answers set state=$2, final_value=$3, verdict=$4, marks=$5, reviewed_by=$6, reviewed_at=now() where id=$1', [id, state, final, v.verdict, v.marks, a.name]);
        await event(tx, a, 'answer', id, action, { read: x.read_value, from: x.final_value, to: final, before: x.state });
        return { verdict: v.verdict, sheetId: x.sheet_id as string, sheetStatus: await refresh(tx, x.sheet_id), auto: x.named && x.settings.autoFinalize !== false && x.state === 'review' /* a reopened sheet waits for its button */ };
      });
      const done = r.sheetStatus === 'ready' && r.auto ? await finalize(a, r.sheetId) : null;
      return { verdict: r.verdict, sheetId: r.sheetId, sheetStatus: done ? 'finalized' : r.sheetStatus, delivery: done };
    },
  };
  const sheets = {
    get: async (a: Actor, id: string) => { const grade = await grader(a); return run(a, async (tx) => {
      const s = await tx.one('select s.*, e.title as exam_title, e.group_name, e.group_ref, e.settings->\'bands\' as bands, e.own, s.held_on::text as held_on, e.layout->>\'pages\' as pages, (select count(*)::int from mathscan.questions q where q.exam_id=e.id) as need from mathscan.sheets s join mathscan.exams e on e.id=s.exam_id where s.id=$1', [id]); if (!s) throw notFound('Sheet');
      const result = (await tx.one('select * from mathscan.results where sheet_id=$1', [id])) ?? null;
      return { ...s, layout: undefined, token: undefined, bands: undefined, result, grade: result && grade({ ...s, marks: result.marks, max_marks: result.max_marks }), scans: await tx.q(`select id, page_no from mathscan.scan_pages where sheet_id=$1 and status='done' order by page_no`, [id]), answers: await tx.q(`${answerSql} where s.id=$1 order by q.no`, [id]),
        history: await tx.q(`select v.action, v.actor_name, v.data, v.created_at, q.no from mathscan.events v left join mathscan.answers x on x.id=v.entity_id left join mathscan.questions q on q.id=x.question_id where v.entity_id=$1 or x.sheet_id=$1 order by v.id desc limit 60`, [id]) };
    }); },
    finalize, deliver,
    async reopen(a: Actor, id: string) {
      const s = await run(a, async (tx) => { const s = await tx.one<SheetRow>('select * from mathscan.sheets where id=$1 for update', [id]); if (s?.status !== 'finalized') throw new Problem(409, 'not_final', 'Only a final result can be reopened.'); return s; });
      const cls = (await run(a, (tx) => tx.one('select group_ref from mathscan.exams where id=$1', [s.exam_id])))?.group_ref === OWN; if (!cls) await host.onResultWithdrawn(a, { sheetId: id, examId: s.exam_id, learnerRef: s.learner_ref }).catch((e) => { throw new Problem(409, 'host_refused', String(e?.message ?? e)); });
      await run(a, async (tx) => { await tx.q('delete from mathscan.results where sheet_id=$1', [id]); await refresh(tx, id); await event(tx, a, 'sheet', id, 'reopened'); });
    },
    remarks: (a: Actor, id: string, text: string) => run(a, async (tx) => { await tx.q('update mathscan.sheets set remarks=$2 where id=$1', [id, text || null]); }),
  };
  const overview = (a: Actor) => view(a, async (tx) => ({
    ...(await tx.one(`select (select count(*)::int from mathscan.exams e where deleted_at is null and ${HIDE}) as exams, (select count(*)::int from mathscan.sheets) as sheets, (select count(*)::int from mathscan.sheets where status='finalized') as finalized,
      (select count(*)::int from mathscan.answers x join mathscan.sheets s on s.id=x.sheet_id join mathscan.exams e on e.id=s.exam_id where x.state='review' and ${HIDE}) as to_check, (select count(*)::int from mathscan.scan_pages where status='failed') as failed, (select count(*)::int from mathscan.results r join mathscan.exams e on e.id=r.exam_id where r.delivery='failed' and ${HIDE}) as undelivered,
      (select count(*)::int from mathscan.answers) as answers, (select count(*)::int from mathscan.answers where state='auto') as auto_read, (select count(*)::int from mathscan.answers where state='edited' and final_value is distinct from read_value) as corrected`)),
    ocr: await ocr.health() }));
  // ---- printed papers without codes ----
  /** The person on a student page, also when the caller may not see that championship sheet: the host decides who is visible. */
  async function byToken(a: Actor, token: string): Promise<Pupil | null> { const s = await run({ ...a, scope: undefined }, (tx) => tx.one<SheetRow>('select * from mathscan.sheets where token=$1', [token])); return s ? (await host.findPupils?.(a, { ref: s.learner_ref }))?.[0] ?? null : null; }
  async function openBatch(a: Actor, id: string, heldOn: string, token: string | null) {
    const pupil = token ? await byToken(a, token) : null;
    await run(a, (tx) => tx.q(`insert into mathscan.batches(id, tenant_id, scope, learner, held_on, created_by) values ($1,$2,$3,$4,$5,$6) on conflict (id) do update set learner=coalesce(mathscan.batches.learner, excluded.learner)`, [id, a.tenantId, a.scope ?? pupil?.scope ?? null, pupil && JSON.stringify(pupil), heldOn, a.userId]));
  }
  const ownExams = (tx: Tx) => tx.q<ExamRow & { layout: any }>(`select * from mathscan.exams e where own and status='published' and deleted_at is null and ${HIDE} order by created_at desc`);
  async function ownPage(a: Actor, p: any, original: Uint8Array, fail: (code: string, msg: string) => Promise<unknown>, seen: (group: string) => void): Promise<'ok'> {
    const r = await ocr.paper(original).catch((e) => { if (e instanceof PageProblem) return null; throw e; });
    // Taken by the camera itself while moving over the table: when nothing is on it, there is nothing to tell.
    const alone = p.filename.startsWith('auto-'), drop = () => run(a, (tx) => tx.q(`update mathscan.scan_pages set status='replaced', processed_at=now() where id=$1`, [p.id]));
    if (!r) { if (alone) await drop(); else await fail('corners_missing', 'No sums or corner marks were found on this picture. Hold the phone over the answer sheet, flat and in good light.'); return 'ok'; }
    const key = p.original_key.replace(/\.\w+$/, '.flat.jpg'); await storage.put(key, r.image);
    await run(a, (tx) => tx.q('update mathscan.scan_pages set flat_key=$2, raw_response=$3 where id=$1', [p.id, key, JSON.stringify({ width: r.width, height: r.height, tables: r.tables, ...(p.raw_response?.skip && { skip: true }), ...(p.raw_response?.replace && { replace: true }) })]));
    const { papers, scope } = await run(a, async (tx) => ({ papers: await ownExams(tx), scope: p.scope ?? (p.batch ? (await tx.one('select scope from mathscan.batches where id=$1', [p.batch]))?.scope : null) as string | null }));
    const m = matchPaper(r.tables, papers.filter((e) => !p.hidden_groups.includes(e.group_ref) && (!e.scope || !scope || e.scope === scope) && !(e.cadence === CUP && p.scope)).map((e) => ({ id: e.id, layout: e.layout as OwnLayout })));
    if (!m) { if (r.tables.some((t) => !t.cut)) await fail('new_paper', 'This paper is new here. Set it up once, then all its copies are checked by themselves.'); else if (alone) await drop(); else await fail('part_missing', 'Only the edge of a table is on this picture. Move the phone so that a whole table is in it.'); return 'ok'; }
    const e = papers.find((x) => x.id === m.exam)!; seen(e.group_ref);
    if (m.extra.length && !p.raw_response?.skip && (!p.scope || e.scope === p.scope) && !(await run(a, (tx) => tx.one(`select 1 from mathscan.questions where exam_id=$1 having sum(marks) >= $2 and $2 > 0`, [e.id, Number((e.settings as any).full) || 0])))) {
      await run(a, (tx) => tx.q('update mathscan.scan_pages set raw_response = raw_response || $2::jsonb where id=$1', [p.id, JSON.stringify({ addTo: e.id, extra: m.extra })]));
      await fail('new_paper', `${m.extra.length > 1 ? `${m.extra.length} tables` : 'A table'} of ${e.title} ${m.extra.length > 1 ? 'are' : 'is'} not set up yet. Set it up once, then all copies are checked by themselves.`); return 'ok';
    }
    const out = await run(a, async (tx) => {
      if (!p.batch) { p.batch = p.id; await tx.q('insert into mathscan.batches(id, tenant_id, scope, held_on, created_by) values ($1,$2,$3,$4,$5) on conflict do nothing', [p.id, a.tenantId, p.scope, today(), p.created_by]); }
      const b = await tx.one('select id, scope, learner, held_on::text as day from mathscan.batches where id=$1 for update', [p.batch]), picked = b.learner as Pupil | null, who = picked && e.cadence === CUP && (!picked.ref.startsWith('student:') || await host.notFor?.(a, picked.ref, e.group_ref)) ? null : picked /* not a student of this championship level: asked again */, sitting = sittingOf(e.cadence!, b.day);
      const s = (await tx.one<SheetRow>(`insert into mathscan.sheets(tenant_id, exam_id, token, learner_ref, learner_name, learner_code, learner_meta, sitting, held_on, scope, named, batch) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        on conflict (exam_id, learner_ref, sitting) do update set updated_at=now() returning *`, [a.tenantId, e.id, randomBytes(9).toString('base64url'), who?.ref ?? `batch:${b.id}`, who?.name ?? 'Name not given', who?.code ?? '', JSON.stringify(who?.meta ?? {}), sitting, b.day, e.cadence === CUP ? null : b.scope ?? who?.scope ?? null, !!who, b.id]))!;
      await tx.one('select 1 from mathscan.sheets where id=$1 for update', [s.id]);
      const byNo = new Map((await questions(tx, e.id)).map((q) => [q.no, q])), have = new Map((await tx.q('select x.id, x.question_id, x.read_value, x.candidates, x.confidence, x.flags, x.state, x.verdict, x.reviewed_by, g.batch from mathscan.answers x left join mathscan.scan_pages g on g.id=x.page_id where x.sheet_id=$1', [s.id])).map((x) => [x.question_id as string, x])), free = { w: r.width, h: r.height };
      const shown = m.answers.map(({ no, page, read }) => { const q = byNo.get(no)!, old = have.get(q.id), was = old && { text: (old.read_value as string | null) ?? '', confidence: Number(old.confidence), flags: old.flags as string[], auto: old.state === 'auto', decided: old.reviewed_by !== null }; return { q, read, old, was, region: { no, page, free, cells: [{ kind: 'int', ...read.place }] } }; });
      const fresh = shown.filter((x) => !x.old), both = shown.filter((x) => x.was && clear(x.was) && clear(x.read)), differ = both.filter((x) => canonical(x.was!.text) !== canonical(x.read.text));
      // Stop was forgotten between two students, or the next student's page slipped in: never mixed into one result.
      if (!p.retake && ((differ.length >= 3 && differ.length >= 0.3 * both.length) || await tx.one(`select 1 from mathscan.scan_pages where batch=$1 and id<>$2 and status='failed' and error_code='other_student' and created_at <= $3`, [b.id, p.id, p.created_at]))) throw new PageProblem('other_student', `The answers here differ from the copy of ${s.named ? s.learner_name : 'the student'} scanned just before. It looks like the next student’s sheet. Choose whose it is.`);
      if (!p.retake && shown.some((x) => x.old && x.old.batch !== b.id)) throw new PageProblem(s.status === 'finalized' ? 'already_final' : 'page_taken', s.status === 'finalized' ? `${s.learner_name} already has a result for ${e.title}.` : `${s.learner_name} already has a copy of ${e.title} here.`, s.id);
      if (s.status === 'finalized' && p.raw_response?.replace) await tx.q('delete from mathscan.results where sheet_id=$1', [s.id]);
      else if (s.status === 'finalized') {
        const lost = differ.find((x) => x.old!.verdict === 'wrong' && !x.was!.decided && canonical(x.read.text) === canonical(x.q.answer)); if (lost) throw new PageProblem('already_final', `Question ${lost.q.no} of ${s.learner_name} reads differently here and may be right.`, s.id);
        if (!fresh.length) { await tx.q(`update mathscan.scan_pages set status='replaced', sheet_id=$2, page_no=$3, batch=$4, error=null, error_code=null, processed_at=now() where id=$1`, [p.id, s.id, m.page, b.id]); return { id: s.id, named: s.named, name: s.learner_name, code: s.learner_code, status: 'finalized' }; } // one picture more than needed
        if (e.cadence === CUP) throw new PageProblem('already_final', `${s.learner_name} already has a result for ${e.title}.`, s.id);
        await tx.q('delete from mathscan.results where sheet_id=$1', [s.id]); // a class paper that got more tables since: marked again with them
      }
      await tx.q(`update mathscan.scan_pages set status='done', sheet_id=$2, page_no=$3, batch=$4, error=null, error_code=null, processed_at=now() where id=$1`, [p.id, s.id, m.page, b.id]);
      const put = (q: Question & { id: string }, x: { value: string | null; sure: number; flags: string[]; auto: boolean; region: unknown; other?: string | null }) => { const v = x.auto ? evaluate(q.answer, x.value, q.marks, e.settings.negativeMark ?? 0) : { verdict: 'pending' as Verdict, marks: 0 };
        return tx.q(`insert into mathscan.answers(tenant_id, sheet_id, question_id, page_id, read_value, candidates, confidence, flags, state, final_value, verdict, marks, region) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
          on conflict (sheet_id, question_id) do update set page_id=excluded.page_id, read_value=excluded.read_value, candidates=excluded.candidates, confidence=excluded.confidence, flags=excluded.flags, state=excluded.state, final_value=excluded.final_value, verdict=excluded.verdict, marks=excluded.marks, region=excluded.region, reviewed_by=null, reviewed_at=null`,
          [a.tenantId, s.id, q.id, p.id, x.value, JSON.stringify([x.value, x.other].filter(Boolean).map((value) => ({ value, confidence: x.sure }))), x.sure, x.flags, x.auto ? 'auto' : 'review', x.auto ? x.value : null, v.verdict, v.marks, x.region && JSON.stringify(x.region)]); };
      for (const { q, read, was, region } of shown) {
        const what = !was || p.retake ? 'take' : join(was, read, q.answer); if (what === 'keep') continue;
        await put(q, { value: canonical(read.text), sure: read.confidence, region, ...(what === 'ask' ? { flags: ['differs'], auto: false, other: canonical(was!.text) } : { flags: read.flags, auto: settle(read, q.answer) }) });
      }
      for (const page of new Set(m.answers.map((x) => x.page))) for (const no of (e.layout as OwnLayout).own[page]!.hand) { const q = byNo.get(no)!; if (!have.has(q.id) || p.retake) await put(q, { value: null, sure: 0, flags: ['by_hand'], auto: false, region: { no, page, free, cells: [{ kind: 'int', x: 0, y: 0, w: 1, h: 1 }] } }); }
      await tx.q(`update mathscan.scan_pages g set status='replaced' where sheet_id=$1 and status='done' and not exists (select 1 from mathscan.answers x where x.page_id=g.id)`, [s.id]); // pictures nothing is taken from any more
      await event(tx, a, 'sheet', s.id, 'page_read', { page: m.page, scan: p.id });
      return { id: s.id, named: s.named, name: s.learner_name, code: s.learner_code, status: await refresh(tx, s.id) };
    });
    if (out.status === 'ready' && out.named) await finalize(a, out.id);
    if (out.status === 'review' && !p.scope) await tell(a, { kind: 'review', title: 'Answers to check', body: `${out.name}${out.code && ` (${out.code})`}, ${e.title}: some answers were not clear.`, path: 'review', groupRef: e.group_ref });
    return 'ok';
  }
  const papers = {
    places: async (a: Actor) => await host.places?.(a) ?? { places: [], shifts: [], levels: [] },
    find: async (a: Actor, q: string) => (q.trim().length < 2 ? [] : await host.findPupils?.(a, { q: q.trim() }) ?? []),
    /** What was read from a paper that is new here, ready to be confirmed. */
    async draft(a: Actor, scanId: string) {
      const { p, all } = await run(a, async (tx) => { const q = (w: string, v: unknown) => tx.q<{ id: string; batch: string | null; raw_response: any }>(`select id, batch, raw_response from mathscan.scan_pages where ${w}=$1 and status='failed' and error_code='new_paper' order by created_at, id`, [v]), [p] = await q('id', scanId); return { p, all: p?.batch ? await q('batch', p.batch) : p ? [p] : [] }; }); if (!p?.raw_response?.tables) throw notFound('New paper'); const hidden = await host.hiddenGroups?.(a) ?? [];
      // every picture of this copy at once, so a paper is set up in one go; the same table on two pictures counts once
      const tables: PaperTable[] = [], good = (t: PaperTable) => t.questions.reduce((n, q) => n + q.sure, 0); let addTo: string | null = p.raw_response.addTo ?? null;
      for (const x of all) { const w = x.raw_response; if (!w?.tables) continue; addTo ??= w.addTo ?? null; for (const [i, t] of (w.tables as PaperTable[]).entries()) { if (t.cut || (w.extra && !w.extra.includes(i))) continue; const j = tables.findIndex((o) => twin(o, t)); if (j < 0) tables.push(t); else if (good(t) > good(tables[j]!)) tables[j] = t; } }
      const mine = (await view(a, async (tx) => { const l: any[] = await ownExams(tx); for (const e of l) e.max = Number((await tx.one('select coalesce(sum(marks),0) as m from mathscan.questions where exam_id=$1', [e.id]))!.m); return l; })).filter((e) => !a.scope || e.scope === a.scope);
      const seen = (await run(a, (tx) => tx.q<{ tables: PaperTable[] | null }>(`select raw_response->'tables' as tables from mathscan.scan_pages where status='failed' and error_code='new_paper' order by created_at desc limit 40`))).flatMap((x) => x.tables ?? []).filter((t) => !t.cut); // other copies of the same paper help
      const agrees = (q: PaperAnswer) => q.confidence >= 0.95 && canonical(q.text) === sumOf(q.lines); /* the student came to the same sum: it was read right */
      return { addTo: mine.some((e) => e.id === addTo) ? addTo : null, tables: tables.map((t) => ({ questions: t.questions.map((q) => ({ lines: q.lines, sure: q.lines.length > 1 && (agrees(q) || seen.some((o) => { const i = t.questions.indexOf(q), x = o.questions[i]; return twin(o, t) && !!x && x.lines.join() === q.lines.join() && agrees(x); })) /* a wrong key would cost every student marks, so everything else is compared with the paper */ })) })), groups: a.scope ? [] : (await host.listGroups(a)).filter((g) => !hidden.includes(g.ref)), papers: mine.map((e) => ({ id: e.id, title: e.title, pages: e.layout.pages, level: e.group_name, max: e.max, full: Number((e.settings as any).full) || null, bands: (e.settings as any).bands ?? null })), levels: (await papers.places(a)).levels, grades: (await host.gradeTables?.(a) ?? []).filter((t) => !t.shift) };
    },
    async create(a: Actor, d: z.infer<typeof PaperIn>) {
      const scan = await run(a, (tx) => tx.one<{ hidden_groups: string[] }>(`select hidden_groups from mathscan.scan_pages where id=$1 and status='failed' and error_code='new_paper'`, [d.scanId])); if (!scan) throw new Problem(409, 'gone', 'This paper has been set up already.');
      if (scan.hidden_groups.includes(OWN)) throw new Problem(403, 'practice', 'The practice login cannot set up papers.');
      if (d.cadence === CUP && a.scope) throw new Problem(403, 'not_allowed', 'Only the head office sets up championship papers.'); const g = d.cadence === CUP && !d.addTo ? await group(a, d.level) : null;
      const id = await run(a, async (tx) => {
        const old = d.addTo ? await exam(tx, a, d.addTo, true) : null; if (old && !old.own) throw notFound('Paper');
        const have = old ? await questions(tx, old.id) : [], page: OwnPage = { tables: [], hand: [] }, qs: any[] = []; let no = have.length;
        for (const t of d.tables) { const nos = t.questions.map((q) => { qs.push({ no: ++no, prompt: q.lines.map((n, i) => (i && n >= 0 ? `+${n}` : `${n}`)).join(''), lines: q.lines.map(String), answer: sumOf(q.lines), marks: t.marks, hand: false }); return no; }); page.tables.push({ nos, lines: t.questions.map((q) => q.lines) }); }
        const full = [...have, ...qs, ...d.hand].reduce((n, q) => n + Number(q.marks), 0), wrong = bandsProblem(d.bands ?? [], full); if (wrong) throw new Problem(422, 'bad_grades', `Grades: ${wrong}`);
        for (const h of d.hand) { qs.push({ no: ++no, prompt: h.prompt, lines: null, answer: '', marks: h.marks, hand: true }); page.hand.push(no); }
        const was = old ? (old.layout as unknown as OwnLayout).own : [], layout: OwnLayout = { version: 1, pages: was.length + 1, regions: [], own: [...was, page] };
        const most = old ? Number((old.settings as any).full) || 0 : g?.maxMarks ?? 0; if (most && full > most) throw new Problem(422, 'too_many_marks', `The paper would have ${full} marks, but this level is out of ${most}.`);
        const e = old ?? (await tx.one<ExamRow>(`insert into mathscan.exams(tenant_id, title, kind, group_ref, group_name, status, settings, created_by, own, cadence, scope) values ($1,$2,'abacus',$3,$4,'published',$5,$6,true,$7,$8) returning *`, [a.tenantId, d.title, g?.ref ?? OWN, g?.name ?? (d.level || d.title), { ...DEFAULT_SETTINGS, digits: 6, negative: true, checkWrong: true, ...(g?.maxMarks && { full: g.maxMarks }) }, a.userId, d.cadence, a.scope ?? null]))!;
        await tx.q(`update mathscan.exams set layout=$2, settings=settings || $3::jsonb, updated_at=now() where id=$1`, [e.id, layout, JSON.stringify({ bands: g || old?.cadence === CUP ? null : d.bands })]);
        await tx.q(`insert into mathscan.questions(tenant_id, exam_id, no, prompt, lines, answer, marks, hand) select $1, $2, x.no, x.prompt, x.lines, x.answer, x.marks, x.hand from jsonb_to_recordset($3::jsonb) as x(no int, prompt text, lines jsonb, answer text, marks numeric, hand boolean)`, [a.tenantId, e.id, JSON.stringify(qs)]);
        await event(tx, a, 'exam', e.id, 'paper_set_up', { page: was.length, questions: qs.length });
        await tx.q(`update mathscan.scan_pages set raw_response = raw_response || '{"skip":true}' where status='failed' and error_code='new_paper' and (id=$1 or batch=(select batch from mathscan.scan_pages where id=$1))`, [d.scanId]); // tables left out on purpose are not asked for again
        await tx.q(`update mathscan.scan_pages set status='queued', attempts=0, error=null, error_code=null where status='failed' and error_code='new_paper'`); // copies that were waiting for this paper
        return e.id;
      });
      return { id };
    },
    /** New ranges count at once, also for copies already checked. */
    grades: (a: Actor, id: string, bands: Band[]) => run(a, async (tx) => {
      const e = await exam(tx, a, id, true); if (!e.own) throw notFound('Paper'); const wrong = bandsProblem(bands, (await questions(tx, id)).reduce((n, q) => n + Number(q.marks), 0)); if (wrong) throw new Problem(422, 'bad_grades', wrong);
      if (!(await tx.q(`update mathscan.exams set settings=settings || $2::jsonb, updated_at=now() where id=$1 returning id`, [id, JSON.stringify({ bands })])).length) throw notFound('Paper'); await event(tx, a, 'exam', id, 'grades_changed', { bands }); }),
    remove: (a: Actor, id: string) => run(a, async (tx) => {
      const e = await exam(tx, a, id, true); if (!e.own) throw notFound('Paper'); if (await tx.one('select 1 from mathscan.sheets where exam_id=$1 limit 1', [id])) throw new Problem(409, 'has_copies', 'Copies of this paper are already checked, so it stays.');
      await tx.q('update mathscan.exams set deleted_at=now() where id=$1', [id]); await event(tx, a, 'exam', id, 'deleted'); }),
    /** Says whose copy it is: a student from the list, or typed details. Works before and after the pages are read. */
    async name(a: Actor, batch: string, d: z.infer<typeof NameIn>) {
      let who: Pupil | undefined;
      if (d.ref) { who = (await host.findPupils?.(a, { ref: d.ref }))?.[0]; if (!who) throw notFound('Student'); }
      else {
        if (d.name.length < 2) throw new Problem(422, 'no_name', 'Enter the student’s name.'); const place = (await papers.places(a)).places.find((x) => x.ref === d.place); if (!place) throw new Problem(422, 'no_place', 'Choose the centre.');
        who = { ref: `typed:${place.ref}:${(d.code || d.name).toLowerCase().replace(/\s+/g, ' ')}`, name: d.name, code: d.code, scope: place.ref, meta: { Centre: place.name, ...(d.shift && { Shift: d.shift }), ...(d.level && { Level: d.level }) } };
      }
      if (who.ref.startsWith('student:')) for (const s of await run(a, (tx) => tx.q<{ group_ref: string }>('select distinct e.group_ref from mathscan.sheets s join mathscan.exams e on e.id=s.exam_id where s.batch=$1 and e.own and e.cadence=$2', [batch, CUP]))) { const no = await host.notFor?.(a, who.ref, s.group_ref); if (no) throw new Problem(422, 'other_level', no); }
      const ready = await run(a, async (tx) => {
        await tx.q('insert into mathscan.batches(id, tenant_id, scope, held_on, created_by) values ($1,$2,$3,$4,$5) on conflict do nothing', [batch, a.tenantId, a.scope ?? null, d.heldOn, a.userId]);
        const b = await tx.one('select id from mathscan.batches where id=$1 for update', [batch]); if (!b) throw notFound('Copy');
        await tx.q('update mathscan.batches set learner=$2, held_on=$3, scope=$4 where id=$1', [batch, JSON.stringify(who), d.heldOn, who!.scope]);
        const done: string[] = [];
        for (const s of await tx.q<SheetRow & { cadence: string; title: string }>('select s.*, e.cadence, e.title from mathscan.sheets s join mathscan.exams e on e.id=s.exam_id where s.batch=$1 and e.own order by s.id', [batch])) {
          const cup = s.cadence === CUP; if (cup && !who!.ref.startsWith('student:')) throw new Problem(422, 'not_registered', 'This is a championship paper. Choose the student from the list, so the marks reach the results.'); if (cup && s.status === 'finalized' && s.learner_ref !== who!.ref) throw new Problem(409, 'final', `These marks are saved for ${s.learner_name}. Open the copy and reopen it first.`);
          const sitting = sittingOf(s.cadence, d.heldOn), other = await tx.one<SheetRow>('select * from mathscan.sheets where exam_id=$1 and learner_ref=$2 and sitting=$3 and id<>$4 for update', [s.exam_id, who!.ref, sitting, s.id]);
          if (other) { // the same student's other page joins; the same page twice needs a yes
            const twice = other.status === 'finalized' || await tx.one('select 1 from mathscan.answers x join mathscan.answers y on y.question_id=x.question_id where x.sheet_id=$1 and y.sheet_id=$2 limit 1', [other.id, s.id]);
            if (twice && !d.replace) throw new Problem(409, 'already_checked', `${who!.name} already has a copy of ${s.title}${cup ? '' : ` for this ${s.cadence === 'monthly' ? 'month' : 'day'}`}.`);
            await tx.q('delete from mathscan.results where sheet_id=$1', [other.id]);
            await tx.q('delete from mathscan.answers where sheet_id=$1 and question_id in (select question_id from mathscan.answers where sheet_id=$2)', [other.id, s.id]);
            await tx.q(`update mathscan.scan_pages g set status='replaced' where sheet_id=$1 and status='done' and not exists (select 1 from mathscan.answers x where x.page_id=g.id)`, [other.id]);
            await tx.q('update mathscan.answers set sheet_id=$2 where sheet_id=$1', [other.id, s.id]); await tx.q('update mathscan.scan_pages set sheet_id=$2 where sheet_id=$1', [other.id, s.id]); await tx.q('update mathscan.scan_pages set student_sheet=null where student_sheet=$1', [other.id]); await tx.q('delete from mathscan.sheets where id=$1', [other.id]);
          }
          await tx.q('update mathscan.sheets set learner_ref=$2, learner_name=$3, learner_code=$4, learner_meta=$5, scope=$6, sitting=$7, held_on=$8, named=true, updated_at=now() where id=$1', [s.id, who!.ref, who!.name, who!.code, JSON.stringify(who!.meta), cup ? null : who!.scope, sitting, d.heldOn]);
          await event(tx, a, 'sheet', s.id, 'named', { name: who!.name, code: who!.code });
          if (s.status !== 'finalized' && await refresh(tx, s.id) === 'ready') done.push(s.id);
        }
        return done;
      });
      for (const id of ready) await finalize(a, id);
      return { name: who.name, code: who.code };
    },
  };

  // ---- the student page ----
  type Found = { sheetId: string; token: string; name: string; code: string; meta: Record<string, string>; level: string; exam: string; plain: string | null; pages: number; done: number[]; status: string };
  async function found(tx: Tx, s: SheetRow, e: ExamRow): Promise<Found> { return { sheetId: s.id, token: s.token, name: s.learner_name, code: s.learner_code, meta: s.learner_meta, level: e.group_name.split(', ')[0]!, exam: e.title, plain: e.blank_token, pages: e.layout?.pages ?? 0, status: s.status, done: (await tx.q(`select distinct page_no from mathscan.scan_pages where sheet_id=$1 and status='done'`, [s.id])).map((x) => x.page_no) }; }
  const students = {
    byCode: async (a: Actor, token: string) => { if (a.scope) { const p = await byToken(a, token); if (!p) throw new Problem(404, 'unknown_student', 'This student page is not from your centre.'); return { sheetId: '', token, name: p.name, code: p.code, meta: p.meta, level: '', exam: '', plain: null, pages: 0, done: [], status: '' } satisfies Found; } return view(a, async (tx) => { const s = await tx.one<SheetRow>('select * from mathscan.sheets where token=$1', [token]), e = s && await exam(tx, a, s.exam_id).catch(() => null); if (!s || !e || e.status !== 'published') throw new Problem(404, 'unknown_student', 'This student page is not known here. It may have been printed before the paper was changed.'); return found(tx, s, e); }); },
    /** No QR code on the page: look the student up by roll number or name. */
    async search(a: Actor, q: string) { const t = q.trim().toLowerCase(); if (t.length < 2) return []; const open = await view(a, (tx) => tx.q<ExamRow>(`select * from mathscan.exams e where status='published' and not own and deleted_at is null and ${HIDE} order by created_at desc`)), lists = new Map<string, Learner[]>(); for (const g of new Set(open.map((e) => e.group_ref))) lists.set(g, await host.listLearners(a, g));
      return open.flatMap((e) => lists.get(e.group_ref)!.filter((l) => `${l.code} ${l.name}`.toLowerCase().includes(t)).map((l) => ({ examId: e.id, exam: e.title, group: e.group_name, ref: l.ref, name: l.name, code: l.code, meta: l.meta }))).sort((x, y) => Number(y.code.toLowerCase() === t) - Number(x.code.toLowerCase() === t)).slice(0, 20); },
    async choose(a: Actor, examId: string, ref: string) { const e = await view(a, (tx) => exam(tx, a, examId)); if (e.status !== 'published') throw new Problem(409, 'not_published', 'This paper is not published.'); const l = (await host.listLearners(a, e.group_ref)).find((x) => x.ref === ref); if (!l) throw notFound('Student'); return run(a, async (tx) => found(tx, (await issue(tx, a, examId, [l]))[0]!, await exam(tx, a, examId))); },
  };
  return { grader, exams, scans, review, sheets, students, papers, overview, processQueue, run, view, exam };
}
export type Service = ReturnType<typeof createService>;
