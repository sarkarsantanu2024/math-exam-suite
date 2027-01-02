// First run: creates .env with random secrets and installs the OCR service's Python environment.
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const s = () => randomBytes(24).toString('hex');
if (!existsSync('.env')) {
  writeFileSync('.env', readFileSync('.env.example', 'utf8').replace('__APP_DB_PASSWORD__', s()).replace('__AUTH_SECRET__', s()).replace('__OCR_TOKEN__', s()));
  console.log('.env created');
}
const dir = 'packages/mathscan/ocr-service', win = process.platform === 'win32';
if (existsSync(dir) && !existsSync(`${dir}/.venv`)) {
  execSync(`${win ? 'python' : 'python3'} -m venv ${dir}/.venv`, { stdio: 'inherit' });
  execSync(`${dir}/.venv/${win ? 'Scripts' : 'bin'}/python -m pip install -r ${dir}/tests/requirements.txt`.replaceAll('/', win ? '\\' : '/'), { stdio: 'inherit' });
}
execSync('pnpm --filter @suite/core generate', { stdio: 'inherit' });
