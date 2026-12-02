/*
 * _stamp-reporter.ts
 * 責務: e2e の全件が 3 ブラウザで通ったときだけ、その合格記録 `lirmena/.e2e-stamp.json` を書く Playwright の reporter。
 *       push の前の hook（`.claude/hooks/push-checks.ps1`）が、この記録の startedAt と lirmena のサイトのファイル
 *       （public/ の外）の更新時刻を比べて、「いまのコードで全件が通ったか」を見る（計画 plans/2026-12-02-check-gates-hardening.md 1-3）。
 * 使う設定: playwright.verify.config.ts だけ（4186 の dist-verify/ を相手にする回）。
 *
 * 記録を書く条件（すべて満たすとき）：
 *   - `npm run test:e2e:full`（e2e/_full.mjs）から回された＝環境変数 E2E_STARTED_AT（build を始めた時刻）がある
 *   - コマンドに絞り込みが無い（ファイル名・--project・--grep・--last-failed などを付けていない）
 *   - chromium・firefox・webkit の 3 つを回した
 *   - 実行の結果が passed（想定外の失敗 0。_browser-gaps.ts の「落ちるはず」が落ちたのは想定どおりなので通る）
 * 全件の回は、始めに前の記録を消す（落ちた回のあとに古い記録が残って「通った」に見えないように）。
 * 絞り込んだ回は記録を書かず、前の記録も消さない（関係する検査ファイルだけを回すのは普段の作業なので）。
 *
 * 記録の中身：{ startedAt, finishedAt, projects, specCount, passed, skipped }
 *   startedAt は build を始めた時刻（UTC）。reporter の onBegin で取ると build のあいだに変えたファイルが
 *   「検査済み」に見えるので、_full.mjs が build の前に取って渡す。
 */

import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter';

// lirmena/.e2e-stamp.json（このファイルの 1 つ上）。package.json が ESM なので __dirname は使えない
const STAMP_PATH = fileURLToPath(new URL('../.e2e-stamp.json', import.meta.url));
const REQUIRED_PROJECTS = ['chromium', 'firefox', 'webkit'];

// playwright のコマンドに、設定ファイルの指定（-c / --config）以外の引数が付いているか＝絞り込んだ回か。
// reporter は playwright の本体のプロセスで動くので、process.argv はそのコマンドのもの。
function _isFiltered(argv: readonly string[]): boolean {
    const at = argv.indexOf('test');
    if (at < 0) return true; // 想定外の起動のしかた＝記録は書かない側に倒す
    const rest = argv.slice(at + 1);
    for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === undefined) continue; // 添字は範囲内（型のための確認）
        if (a === '-c' || a === '--config') { i++; continue; }
        if (a.startsWith('--config=')) continue;
        return true;
    }
    return false;
}

export default class StampReporter implements Reporter {
    private readonly startedAt = process.env.E2E_STARTED_AT;
    private full = false;
    private projects: string[] = [];
    private readonly files = new Set<string>();
    private passed = 0;
    private skipped = 0;

    onBegin(_config: FullConfig, suite: Suite): void {
        this.projects = suite.suites.map(s => s.title);
        this.full = this.startedAt !== undefined && !_isFiltered(process.argv)
            && REQUIRED_PROJECTS.every(p => this.projects.includes(p));
        if (this.startedAt !== undefined && !this.full) {
            console.log('[e2e-stamp] 絞り込みがあるか、3 ブラウザがそろっていないので、記録は書かない');
        }
        if (this.full && existsSync(STAMP_PATH)) rmSync(STAMP_PATH);
            }

    onTestEnd(test: TestCase, result: TestResult): void {
        this.files.add(test.location.file);
        if (result.status === 'skipped') this.skipped++;
        else if (test.outcome() === 'expected') this.passed++;
    }

    onEnd(result: FullResult): void {
        if (!this.full) return;
        if (result.status !== 'passed') {
            console.log(`[e2e-stamp] 結果が ${result.status} なので、記録は書かない`);
            return;
        }
        const stamp = {
            startedAt: this.startedAt,
            finishedAt: new Date().toISOString(),
            projects: this.projects,
            specCount: this.files.size,
            passed: this.passed,
            skipped: this.skipped,
        };
        writeFileSync(STAMP_PATH, JSON.stringify(stamp, null, 2) + '\n', 'utf-8');
        console.log(`[e2e-stamp] 記録を書いた：${STAMP_PATH}（startedAt ${this.startedAt}）`);
    }

    printsToStdio(): boolean {
        return false;
    }
}
