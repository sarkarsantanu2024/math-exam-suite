import type pg from 'pg';
import { database } from './server/db';
import { createHandler } from './server/http';
import { createService } from './server/service';
import type { MathScanHost, OcrProvider, Storage } from './types';

export * from './types';
export { databaseStorage, diskStorage, httpOcr, PageProblem } from './server/providers';
export { canonical, classify, evaluate, fitsBoxes, total } from './evaluate';
export { LOOSE, OWN } from './server/service';
export { coverOf, guess, levelIn, near } from './cover';
export { bandsProblem, fitBands, gradeOf, join, matchPaper, settle } from './own';
export { GENERATORS, generate } from './generate';
export { place, parseCode, qrPlain, qrStudent, qrText } from './layout';

/** Plug MathScan into any application: give it a database pool, storage, a reader and a host. */
export function createMathScan(o: { pool: pg.Pool; storage: Storage; ocr: OcrProvider; host: MathScanHost; basePath: string; background?: (work: () => Promise<void>) => void }) {
  const service = createService({ host: o.host, storage: o.storage, ocr: o.ocr, withTenant: database(o.pool) });
  return { service, handle: createHandler({ host: o.host, svc: service, basePath: o.basePath, background: o.background ?? ((w) => void w()) }) };
}
