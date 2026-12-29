import ExcelJS from 'exceljs';
/** The one shape every report uses, whatever format it leaves in. */
export type Column = { key: string; label: string; num?: boolean };
export type Table = { title: string; subtitle?: string; columns: Column[]; rows: Record<string, string | number | null>[] };

// A leading = + - @ in a name could run as a formula when the file is opened. Numbers are left alone.
const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) && !/^[+-]?\d+(\.\d+)?$/.test(v) ? `'${v}` : v);

export function tableCsv(t: Table) {
  const cell = (v: unknown) => { const s = typeof v === 'string' ? safe(v) : String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  return '\ufeff' + [t.columns.map((c) => c.label), ...t.rows.map((r) => t.columns.map((c) => r[c.key]))].map((r) => r.map(cell).join(',')).join('\r\n');
}

export async function tablesXlsx(tables: Table[]): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  for (const t of tables) {
    const ws = wb.addWorksheet(t.title.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }],
      pageSetup: { paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0, orientation: t.columns.length > 8 ? 'landscape' : 'portrait', printTitlesRow: '1:1', margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } } });
    ws.columns = t.columns.map((c) => ({ header: c.label, key: c.key, width: Math.min(42, Math.max(c.label.length, ...t.rows.slice(0, 300).map((r) => String(r[c.key] ?? '').length)) + 3), style: { alignment: { horizontal: c.num ? 'right' : 'left', vertical: 'top' } } }));
    ws.getRow(1).font = { bold: true }; ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6EDE8' } };
    t.rows.forEach((r) => ws.addRow(Object.fromEntries(t.columns.map((c) => [c.key, typeof r[c.key] === 'string' ? safe(r[c.key] as string) : r[c.key]]))));
    if (t.rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: t.columns.length } };
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

/** Text as Excel and older programs save it: UTF-8, UTF-16 ("Unicode text") or Windows-1252. */
function decode(d: Uint8Array) { if ((d[0] === 0xff && d[1] === 0xfe) || (d[0] === 0xfe && d[1] === 0xff)) return new TextDecoder(d[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(d); try { return new TextDecoder('utf-8', { fatal: true }).decode(d); } catch { return new TextDecoder('windows-1252').decode(d); } }
/** Reads XLSX, or text with commas, semicolons or tabs (.csv, .tsv, .txt), into rows of text. Dates come out as YYYY-MM-DD. */
export async function readSheet(filename: string, data: Uint8Array, maxCols = 20): Promise<string[][]> {
  if (/\.(csv|tsv|txt)$/i.test(filename)) {
    const s = decode(data).replace(/^\ufeff/, ''), first = s.slice(0, s.search(/[\r\n]|$/)).replace(/"[^"]*"/g, ''), sep = ['\t', ';', ','].reduce((a, b) => (first.split(b).length > first.split(a).length ? b : a), ','), rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!;
      if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
      else if (c === '"' && !cell) quoted = true;
      else if (c === sep) { row.push(cell.trim()); cell = ''; }
      else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
      else if (c !== '\r') cell += c;
    }
    if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
    return rows.filter((r) => r.some(Boolean));
  }
  const wb = new ExcelJS.Workbook(), rows: string[][] = [];
  await wb.xlsx.load(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
  wb.worksheets[0]?.eachRow((r) => { rows.push(Array.from({ length: Math.min(maxCols, r.cellCount) }, (_, i) => { const c = r.getCell(i + 1); return c.value instanceof Date ? c.value.toISOString().slice(0, 10) : c.text.trim(); })); });
  return rows.filter((r) => r.some(Boolean));
}
