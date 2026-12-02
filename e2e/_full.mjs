/*
 * _full.mjs — `npm run test:e2e:full` の本体（計画 plans/2026-12-02-check-gates-hardening.md 1-3 (a)）。
 * e2e の全件を、検証用のビルド（dist-verify/ を 4186 で配信）に向けて 3 ブラウザで回す。
 * 通れば e2e/_stamp-reporter.ts が lirmena/.e2e-stamp.json に合格記録を書き、push の前の hook がそれを見る。
 *
 * やること：
 *   1. 前の合格記録を消す（この回が build や検査の読み込みで落ちても、古い記録が「通った」に見えないように）
 *   2. build を始める前の時刻を環境変数 E2E_STARTED_AT に入れる（この時刻より後に変えたファイルは「検査済み」にしない）
 *   3. `npm run build:verify`（dist-verify/ を作る）
 *   4. 4186 が応答するかを見る（`npm run preview:verify` を立てておく。新しく取り出した直後は dist-verify/ が無くて
 *      preview が立たないので、build を先にする。立っていなければ「立ててから回し直す」と出して止める）
 *   5. playwright を検証用の設定で、引数なしで回す
 * 引数は受け付けない（絞り込んだら全件ではない。1 本だけ回すときは test:e2e:verify を使う）。
 */

import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

if (process.argv.length > 2) {
    console.error('[test:e2e:full] 引数は付けられない（絞り込むなら npm run test:e2e:verify -- <ファイル名>）');
    process.exit(2);
}

rmSync(fileURLToPath(new URL('../.e2e-stamp.json', import.meta.url)), { force: true });
const env = { ...process.env, E2E_STARTED_AT: new Date().toISOString() };
const run = (cmd) => spawnSync(cmd, { stdio: 'inherit', env, shell: true }).status ?? 1;

const built = run('npm run build:verify');
if (built !== 0) process.exit(built);

const url = 'http://127.0.0.1:4186/lirmena/';
try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
} catch (e) {
    console.error(`[test:e2e:full] ${url} が応答しない（${e instanceof Error ? e.message : e}）。dist-verify/ はできたので、npm run preview:verify を立ててから回し直す`);
    process.exit(2);
}

process.exit(run('npx playwright test -c playwright.verify.config.ts'));
