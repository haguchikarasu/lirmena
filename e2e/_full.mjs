/*
 * _full.mjs — `npm run test:e2e:full` の本体（計画 plans/2026-12-02-check-gates-hardening.md 1-3 (a)）。
 * e2e の全件を、検証用のビルド（dist-verify/ を 4186 で配信）に向けて 3 ブラウザで回す。
 * 通れば e2e/_stamp-reporter.ts が lirmena/.e2e-stamp.json に記録を書き、push の前の hook がそれを見る。
 *
 * やること：
 *   1. 4186 が応答するかを見る（先に `npm run preview:verify` を立てておく。立っていなければ止める）
 *   2. build を始める前の時刻を環境変数 E2E_STARTED_AT に入れる（この時刻より後に変えたファイルは「検査済み」にしない）
 *   3. `npm run test:e2e:verify`（build:verify → playwright）を引数なしで呼ぶ
 * 引数は受け付けない（絞り込んだら全件ではない。1 本だけ回すときは test:e2e:verify を使う）。
 */

import { spawnSync } from 'node:child_process';

if (process.argv.length > 2) {
    console.error('[test:e2e:full] 引数は付けられない（絞り込むなら npm run test:e2e:verify -- <ファイル名>）');
    process.exit(2);
}

const url = 'http://127.0.0.1:4186/lirmena/';
try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
} catch (e) {
    console.error(`[test:e2e:full] ${url} が応答しない（${e instanceof Error ? e.message : e}）。先に npm run preview:verify を立てる`);
    process.exit(2);
}

const env = { ...process.env, E2E_STARTED_AT: new Date().toISOString() };
const r = spawnSync('npm', ['run', 'test:e2e:verify'], { stdio: 'inherit', env, shell: true });
process.exit(r.status ?? 1);
