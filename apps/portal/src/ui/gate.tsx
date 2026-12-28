import { Logo } from './logo';
export function Gate({ children }: { children: React.ReactNode }) {
  const rods = [2, 5, 1, 7, 3, 9, 4];
  return <div className="gate"><aside><div className="x-row"><Logo /><b>Exam Portal</b></div><h1 style={{ marginTop: 18 }}>Abacus and Vedic maths exams, from registration to rank.</h1>
    <svg className="deco" viewBox="0 0 420 190" aria-hidden style={{ width: '100%', maxWidth: 520 }}><path d="M0 58h420" stroke="#eef5f1" strokeWidth="5" />{rods.map((n, i) => { const x = 30 + i * 60, five = n >= 5, ones = n % 5; return <g key={i}><path d={`M${x} 0v190`} stroke="#5d9383" strokeWidth="2" /><ellipse cx={x} cy={five ? 44 : 16} rx="21" ry="11" fill="#f08a76" />{[0, 1, 2, 3].map((k) => <ellipse key={k} cx={x} cy={k < ones ? 74 + k * 23 : 179 - (3 - k) * 23} rx="21" ry="11" fill="#eef5f1" />)}</g>; })}</svg></aside><section>{children}</section></div>;
}
