import type { Table } from '@nexvora/print';
import type { Actor } from '../types';
import type { LearnerReport } from '../pdf';
import { HIDE, Problem, type Service } from './service';

export const REPORTS = { results: 'Student results', centres: 'Centre wise', progress: 'Student progress', questions: 'Question analysis', answers: 'Answer detail', pending: 'Waiting for checking' } as const;
export type ReportKind = keyof typeof REPORTS;
export type Filters = { examId: string | null; q: string | null; from: string | null; to: string | null };
const day = (d: Date | string) => new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

export function createReports(svc: Service) {
  const where = `${HIDE} and ($1::uuid is null or e.id=$1) and ($2::text is null or s.learner_name ilike '%'||$2||'%' or s.learner_code ilike '%'||$2||'%')`;
  const dated = `and ($3::date is null or (r.finalized_at at time zone 'Asia/Kolkata') >= $3::date) and ($4::date is null or (r.finalized_at at time zone 'Asia/Kolkata') < $4::date + 1)`;
  async function table(a: Actor, kind: ReportKind, f: Filters): Promise<Table> {
    const grade = kind === 'results' ? await svc.grader(a) : () => '';
    return svc.view(a, async (tx) => {
      const exam = f.examId ? (await tx.one('select title, group_name from mathscan.exams where id=$1', [f.examId])) : null;
      if (f.examId && !exam) throw new Problem(404, 'not_found', 'Exam was not found.');
      const subtitle = [exam ? `${exam.title}, ${exam.group_name}` : 'All exams', f.q && `matching "${f.q}"`, f.from && `from ${day(f.from)}`, f.to && `to ${day(f.to)}`, `printed ${day(new Date())}`].filter(Boolean).join('  ·  ');
      const base = [f.examId, f.q], all = [...base, f.from, f.to];
      if (kind === 'results') {
        const rows = await tx.q(`select s.learner_code, s.learner_name, s.learner_meta, e.title, e.own, e.group_ref, e.group_name, e.settings->'bands' as bands, s.held_on::text as held_on, r.* from mathscan.results r join mathscan.sheets s on s.id=r.sheet_id join mathscan.exams e on e.id=r.exam_id where ${where} ${dated} order by e.created_at desc, r.marks desc, s.learner_code`, all);
        const metaKeys = [...new Set(rows.flatMap((r) => Object.keys(r.learner_meta)))];
        return { title: REPORTS.results, subtitle, columns: [{ key: 'code', label: 'Roll no' }, { key: 'name', label: 'Name' }, ...metaKeys.map((k) => ({ key: `m_${k}`, label: k })), ...(f.examId ? [] : [{ key: 'exam', label: 'Exam' }]), { key: 'group', label: 'Level' },
          { key: 'marks', label: 'Marks', num: true }, { key: 'max', label: 'Out of', num: true }, { key: 'grade', label: 'Grade' }, ...(rows.some((r) => r.held_on) ? [{ key: 'held', label: 'Exam date' }] : []), { key: 'date', label: 'Marked on' }],
          rows: rows.map((r) => ({ code: r.learner_code, name: r.learner_name, ...Object.fromEntries(metaKeys.map((k) => [`m_${k}`, r.learner_meta[k] ?? ''])), exam: r.title, group: r.group_name, marks: r.marks, max: r.max_marks, grade: grade(r as any), correct: r.correct, wrong: r.wrong, blank: r.blank + r.unreadable, held: r.held_on ? day(r.held_on) : '', date: day(r.finalized_at) })) };
      }
      if (kind === 'progress') { // class copies only: one line per student, from the first copy to the latest
        const rows = await tx.q(`select s.learner_ref, (array_agg(s.learner_code order by x.day desc, x.at desc))[1] as code, (array_agg(s.learner_name order by x.day desc, x.at desc))[1] as name, (array_agg(s.learner_meta order by x.day desc, x.at desc))[1] as meta, (array_agg(e.group_name order by x.day desc, x.at desc))[1] as level,
            count(*)::int as n, round(avg(x.pct))::int as avg, round((array_agg(x.pct order by x.day, x.at))[1])::int as first, round((array_agg(x.pct order by x.day desc, x.at desc))[1])::int as last, max(x.day)::text as day
          from mathscan.results r join mathscan.sheets s on s.id=r.sheet_id join mathscan.exams e on e.id=r.exam_id cross join lateral (select r.marks * 100.0 / nullif(r.max_marks, 0) as pct, coalesce(s.held_on, (r.finalized_at at time zone 'Asia/Kolkata')::date) as day, r.finalized_at as at) x where e.own and e.cadence<>'championship' and ${where} ${dated} group by s.learner_ref order by avg desc nulls last, name`, all);
        return { title: REPORTS.progress, subtitle, columns: [{ key: 'code', label: 'Roll no' }, { key: 'name', label: 'Name' }, { key: 'centre', label: 'Centre' }, { key: 'level', label: 'Level' }, { key: 'n', label: 'Copies', num: true }, { key: 'avg', label: 'Average %', num: true }, { key: 'first', label: 'First %', num: true }, { key: 'last', label: 'Latest %', num: true }, { key: 'step', label: 'Change', num: true }, { key: 'day', label: 'Last copy' }],
          rows: rows.map((r) => ({ code: r.code, name: r.name, centre: r.meta?.Centre ?? '', level: r.level, n: r.n, avg: r.avg, first: r.first, last: r.last, step: r.n > 1 && r.last !== null && r.first !== null ? `${r.last > r.first ? '+' : ''}${r.last - r.first}` : '', day: r.day ? day(r.day) : '' })) };
      }
      if (kind === 'centres') {
        const rows = await tx.q(`select coalesce(s.learner_meta->>'Centre','') as centre, e.title, e.group_name, coalesce(nullif(s.sitting,''), to_char(r.finalized_at at time zone 'Asia/Kolkata','YYYY-MM')) as sitting, count(*)::int as n, round(avg(r.marks),1) as avg, max(r.marks) as top, min(r.marks) as low, max(r.max_marks) as max, round(avg(r.accuracy),1) as acc
          from mathscan.results r join mathscan.sheets s on s.id=r.sheet_id join mathscan.exams e on e.id=r.exam_id where ${where} ${dated} group by 1,2,3,4 order by 4 desc, 1, 3, 2`, all);
        const when = (x: string) => (x.length > 7 ? day(x) : new Date(`${x}-15`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }));
        return { title: REPORTS.centres, subtitle, columns: [{ key: 'name', label: 'Centre' }, { key: 'when', label: 'When' }, { key: 'group', label: 'Level' }, { key: 'exam', label: 'Exam' }, { key: 'n', label: 'Students', num: true }, { key: 'avg', label: 'Average', num: true }, { key: 'top', label: 'Highest', num: true }, { key: 'low', label: 'Lowest', num: true }, { key: 'max', label: 'Out of', num: true }, { key: 'acc', label: 'Accuracy %', num: true }],
          rows: rows.map((r) => ({ name: r.centre || 'Not given', when: when(r.sitting), group: r.group_name, exam: r.title, n: r.n, avg: r.avg, top: r.top, low: r.low, max: r.max, acc: r.acc })) };
      }
      if (kind === 'questions') {
        const rows = await tx.q(`select e.title, q.no, q.prompt, q.answer, count(x.id)::int as n, count(*) filter (where x.verdict='correct')::int as c, count(*) filter (where x.verdict='wrong')::int as w, count(*) filter (where x.verdict in ('blank','unreadable'))::int as b,
            (select y.final_value from mathscan.answers y where y.question_id=q.id and y.verdict='wrong' group by y.final_value order by count(*) desc, y.final_value limit 1) as common
          from mathscan.questions q join mathscan.exams e on e.id=q.exam_id join mathscan.answers x on x.question_id=q.id join mathscan.sheets s on s.id=x.sheet_id where ${where} and x.verdict not in ('pending','marked') group by e.id, q.id order by e.created_at desc, q.no`, base);
        return { title: REPORTS.questions, subtitle, columns: [...(f.examId ? [] : [{ key: 'exam', label: 'Exam' }]), { key: 'no', label: 'No', num: true }, { key: 'prompt', label: 'Question' }, { key: 'answer', label: 'Answer', num: true }, { key: 'n', label: 'Sheets', num: true }, { key: 'c', label: 'Correct', num: true }, { key: 'w', label: 'Wrong', num: true }, { key: 'b', label: 'Blank', num: true }, { key: 'pct', label: 'Correct %', num: true }, { key: 'common', label: 'Most common wrong answer', num: true }],
          rows: rows.map((r) => ({ exam: r.title, no: r.no, prompt: r.prompt, answer: r.answer, n: r.n, c: r.c, w: r.w, b: r.b, pct: Math.round((r.c / r.n) * 1000) / 10, common: r.common })) };
      }
      if (kind === 'answers') {
        const rows = await tx.q(`select e.title, s.learner_code, s.learner_name, q.no, q.prompt, q.answer, x.read_value, x.final_value, x.verdict, x.marks, x.state, x.reviewed_by from mathscan.answers x join mathscan.questions q on q.id=x.question_id join mathscan.sheets s on s.id=x.sheet_id join mathscan.exams e on e.id=s.exam_id where ${where} order by e.created_at desc, s.learner_code, q.no limit 100000`, base);
        return { title: REPORTS.answers, subtitle, columns: [...(f.examId ? [] : [{ key: 'title', label: 'Exam' }]), { key: 'learner_code', label: 'Roll no' }, { key: 'learner_name', label: 'Name' }, { key: 'no', label: 'No', num: true }, { key: 'prompt', label: 'Question' }, { key: 'answer', label: 'Answer', num: true }, { key: 'read_value', label: 'Scanner read', num: true }, { key: 'final_value', label: 'Final', num: true }, { key: 'verdict', label: 'Result' }, { key: 'marks', label: 'Marks', num: true }, { key: 'reviewed_by', label: 'Checked by' }], rows };
      }
      const rows = await tx.q(`select e.title, s.learner_code, s.learner_name, s.status, count(x.id)::int as read, count(*) filter (where x.state='review')::int as open from mathscan.sheets s join mathscan.exams e on e.id=s.exam_id left join mathscan.answers x on x.sheet_id=s.id where ${where} and s.status<>'finalized' group by e.id, s.id order by e.created_at desc, s.learner_code`, base);
      const words: Record<string, string> = { issued: 'Not scanned', partial: 'Page missing', review: 'Answers to check', ready: 'Ready to finalise' };
      return { title: REPORTS.pending, subtitle, columns: [...(f.examId ? [] : [{ key: 'title', label: 'Exam' }]), { key: 'learner_code', label: 'Roll no' }, { key: 'learner_name', label: 'Name' }, { key: 'state', label: 'Status' }, { key: 'read', label: 'Answers read', num: true }, { key: 'open', label: 'To check', num: true }], rows: rows.map((r) => ({ ...r, state: words[r.status]! })) };
    });
  }
  async function learnerReports(a: Actor, f: { sheetId?: string; examId?: string | null }): Promise<LearnerReport[]> {
    const grade = await svc.grader(a);
    return svc.run(a, async (tx) => {
      const rows = await tx.q(`select s.*, r.marks, r.max_marks, r.accuracy, r.correct, r.wrong, r.blank, r.unreadable, r.finalized_at, s.held_on::text as held_on, e.title, e.own, e.group_ref, e.group_name, e.settings->'bands' as bands from mathscan.results r join mathscan.sheets s on s.id=r.sheet_id join mathscan.exams e on e.id=r.exam_id where ($1::uuid is null or s.id=$1) and ($2::uuid is null or e.id=$2) order by s.learner_code limit 1000`, [f.sheetId ?? null, f.examId ?? null]);
      if (!rows.length) throw new Problem(422, 'no_results', 'There are no final results to print.');
      return rows.map((r) => ({ exam: r.title, group: r.group_name, date: day(r.held_on ?? r.finalized_at), name: r.learner_name, code: r.learner_code, meta: r.learner_meta, remarks: r.remarks, marks: r.marks, max: r.max_marks, grade: grade(r as any) }));
    });
  }
  return { table, learnerReports };
}
