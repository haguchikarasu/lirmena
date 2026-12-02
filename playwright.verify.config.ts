/*
 * 検証用の Playwright 設定（2026-11-27〜）。`playwright.config.ts` と同じ検査を、別のビルド・別のポートに向けて回す。
 *
 * ねらい：e2e を、作者の目視（`起動.bat` の 4174・5173）と同時に回せるようにする。
 *   検査の前に必ず dist-verify/ をビルドし直す（2026-12-02〜。古いビルドを相手に緑になるのを防ぐ）。
 *   - 既定の設定は 4174 を使い、毎回 `dist/` をビルドし直す。4174 は `起動.bat` の preview が使っているので、
 *     同時には回せない。`dist/` も共有なので、検査の最中にビルドすると見ているページが変わる。
 *   - この設定は `dist-verify/`（追跡しない）を 4186 で配信したものを見る。`dist/` と 4174 には触らない。
 *
 * 使い方（`lirmena/` で）：
 *   npm run preview:verify   … dist-verify/ を 4186 で配信する（先に立てておく。終わったら止める）
 *   npm run test:e2e:verify  … build:verify（型検査のあと dist-verify/ にビルド）をしてから、この設定で e2e を回す
 *                              （`-- <ファイル名>` や `-- --project=chromium` を後ろに付けられる）
 *   npm run test:e2e:full    … 全件を 3 ブラウザで回す。通れば lirmena/.e2e-stamp.json に記録を書く（e2e/_full.mjs・
 *                              e2e/_stamp-reporter.ts。push の前の hook がこの記録を見る）。引数は付けられない
 * 見た目の比較（tool/visual-baseline/capture.mjs）も既定で 4186 を見るので、同じ preview を相手に同時に回せる。
 * ただし e2e のビルドが終わってから採取を始める（ビルドの最中は dist-verify/ が入れ替わる）。
 *
 * サーバは立てない（webServer を外す）＝先に preview:verify を立てておく。ビルドし直しても preview は立て直さなくてよい
 * （`vite preview` は配信のたびにファイルを読む）。e2e の全件を回しているあいだは、別に test:e2e:verify・build:verify を
 * 回さない（検査の最中に dist-verify/ が入れ替わる）。
 */

import base from './playwright.config';

export default {
    ...base,
    use: { ...base.use, baseURL: 'http://127.0.0.1:4186/lirmena/' },
    webServer: undefined,
    // test.only が残っていたら全件を回さずに失敗させる（その 1 件だけ通って「全件が通った」記録が書かれるのを防ぐ）
    forbidOnly: true,
    // 全件が 3 ブラウザで通った回だけ記録を書く（_stamp-reporter.ts）。絞り込んだ回は何もしない
    reporter: [['list'], ['./e2e/_stamp-reporter.ts']],
};
