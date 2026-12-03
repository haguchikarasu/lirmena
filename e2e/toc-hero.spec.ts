/*
 * 目次のヒーロー E2E：巻の素材の初期表示（ちらつき回避）と表紙ギャラリー（要件 06-7）。
 *
 * 守りたい不変条件：**stage 2 以上の読者に第1巻の絵を一瞬も見せない**。
 * index.html の <img id="idx-hero-img">（とロゴ・背景）は src 属性を持たず、直後の早期 <script> が端末の stage
 * （lirmena.storyStage）から core/theme.ts の規約どおり URL を組んで入れる。src 属性を書き戻すとプリロードスキャナが
 * 第1巻を先読みして再発するが、それを止める機械ゲートは他に無い（tsc は HTML を見ず、depcruise は import しか見ない）。
 * 早期スクリプトの「stage → 素材の組」は core/theme.ts の themeKeyForStage の複製なので、ここで照合する。
 *
 * 実データの story.json は触らず page.route で fixture に差し替える（toc-preview.spec.ts と同じ流儀）。
 * **素材も route で 1x1 PNG に差し替える**：main の public には第2巻・完結の素材が無い（404 → onerror が第1巻へ落とす）。
 * 拡張子が .avif でもブラウザは Content-Type を見るので描画され、onerror は発火しない。
 *
 * 検証観点：
 *   1. キャッシュと read が stage 2 で整合しているとき、第1巻の絵を一度も取得しない（＝ちらつかない）
 *   2. 初回訪問は第1巻で描き、ロード後に stage がキャッシュされる。食い違うキャッシュは story.json が正
 *   3. 早期スクリプトの対応（1〜4 → volNN、5 → final、不正値 → 第1巻）が core/theme.ts の規約と同じ
 *   4. 表紙ギャラリー（横スクロール＋scroll snap）：未来の巻を見せない・閲覧位置と stage を混ぜない・ボタン／ドット／
 *      ← →／横のスクロールで移れる・開いてから落ち着くまで・作り直し・画面幅の変更で別の巻の絵が一瞬も見えない
 *   5. 隣の巻の絵の先読み（R17）：落ち着いたら隣の巻だけを取得する（離れた巻は取得しない）。遅い回線でも黒い板を見せない
 *   6. 押せる大きさ（点の箱 24／44px）・ホバーできない端末の送りボタン・ロゴの上からでも払える
 */

import { test, expect, useMacTab } from './_fixtures';
import type { Browser, Page, Route } from '@playwright/test';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { buildStageTable } from '../src/volumes';
import { required } from '../src/core/required';
import { isStoryData } from '../src/story-integrity';

// stage 2 になる最小 fixture。vol1 は ep2-sec1 が未公開＝全 sec 公開ではないので afterword:false と整合する
// （story-integrity (e')）。通し番号は 01-01=0 / 01-02=1 / 03-01=2。read=['01-02'] で vol1 の最終公開 sec に到達し、
// 次巻冒頭 03-01 が公開済みなので stage 2。read に 03-01 も足すと最終巻の最終公開 sec に達して stage 3＝物語完結
// （2 巻の fixture なので完結は stage 3。実データでは 5）
const FIXTURE_STORY = [
    {
        volume: 1,
        epRange: [1, 2],
        afterword: { published: false },
        episodes: [
            { id: 1, title: '第1話', sections: [{ id: 1, published: true }, { id: 2, published: true }] },
            { id: 2, title: '第2話', sections: [{ id: 1, published: false }] },
        ],
    },
    {
        volume: 2,
        epRange: [3, 3],
        afterword: { published: false },
        episodes: [
            { id: 3, title: '第3話', sections: [{ id: 1, published: true }, { id: 2, published: false }] },
        ],
    },
];
const READ_STAGE2 = ['01-02'];
const READ_COMPLETED = ['01-02', '03-01'];

// 1x1 透明 PNG。拡張子 .avif / .webp のリクエストにこれを返しても Content-Type が優先されるので描画される。
const PNG_1X1 = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
);

async function mockStoryJson(page: Page, story: unknown): Promise<void> {
    await page.route('**/story.json', async (route: Route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(story) });
    });
}

// 巻の素材（*/theme/*）を実体から切り離す。delayFor に当たる URL だけ遅らせる（遅い回線の模擬）。
// ms＝決まった時間だけ遅らせる。until＝検査がその Promise を解くまで返さない（「届く前」を検査の速さに関係なく作れる）
async function mockThemeFiles(page: Page, delayFor?: { match: string; ms?: number; until?: Promise<void> }): Promise<void> {
    await page.route('**/theme/*', async (route: Route) => {
        if (delayFor && route.request().url().includes(delayFor.match)) {
            if (delayFor.until) await delayFor.until;
            else await new Promise((r) => setTimeout(r, delayFor.ms ?? 0));
        }
        await route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 });
    });
}

// ページが取得したヒーローの絵の URL を時系列で集める
function collectHeroRequests(page: Page): string[] {
    const seen: string[] = [];
    page.on('request', (req) => {
        const url = decodeURI(req.url());
        if (url.includes('/theme/hero-wide')) seen.push(url);
    });
    return seen;
}

async function seed(page: Page, items: Record<string, string>): Promise<void> {
    await page.addInitScript((kv) => {
        for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v);
    }, items);
}

const img = (page: Page) => page.locator('#idx-hero-img');

test.describe('目次のヒーロー：巻の素材の初期表示', () => {
    test('stage 2 のキャッシュがあるとき第1巻の絵を一度も取得しない（ちらつき回帰）', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2), 'lirmena.storyStage': '2' });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        const heroes = collectHeroRequests(page);

        await page.goto('/lirmena/');
        await expect(page.locator('#episodes-area .idx-vol-card').first()).toBeVisible();

        // 第1巻の絵が先に要求されていたら「一瞬見えた」ということ（落ち着いたあとの先読みは別。最初の 1 枚を見る）
        expect(heroes[0]).toMatch(/\/vol02\/theme\/hero-wide\.avif$/);
        await expect(img(page)).toHaveAttribute('src', /vol02\/theme\/hero-wide\.avif$/);
        await expect(page.locator('#idx-hero-logo')).toHaveAttribute('src', /vol02\/theme\/logo\.webp$/);
        await expect(page.locator('#idx-page-bg')).toHaveAttribute('src', /vol02\/theme\/page-bg\.avif$/);
    });

    test('初回訪問は第1巻で描き、ロード後に stage がキャッシュされる', async ({ page }) => {
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await expect(page.locator('#episodes-area .idx-vol-card').first()).toBeVisible();

        await expect(img(page)).toHaveAttribute('src', /vol01\/theme\/hero-wide\.avif$/);
        expect(await page.evaluate(() => localStorage.getItem('lirmena.storyStage'))).toBe('1');
    });

    test('キャッシュが read と食い違うときは story.json が正で、第2巻の素材に収束しキャッシュも直る', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2), 'lirmena.storyStage': '1' });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');

        await expect(img(page)).toHaveAttribute('src', /vol02\/theme\/hero-wide\.avif$/);
        await expect(page.locator('#idx-hero-logo')).toHaveAttribute('src', /vol02\/theme\/logo\.webp$/);
        expect(await page.evaluate(() => localStorage.getItem('lirmena.storyStage'))).toBe('2');
    });

    // 以下の 5 件は、story.json をわざと返さず、まだ無い完結の素材（final/theme）の読み込みにも失敗する。そのエラーだけを許す
    test.describe(() => {
    test.use({ allowConsoleErrors: /\/story\.json:|\/final\/theme\// });

    // 早期スクリプトだけの振る舞いを見る：story.json を返さない（index.ts が stage を算出し直さない）
    for (const [stage, dir] of [['3', 'vol03'], ['5', 'final'], ['9', 'vol01'], ['', 'vol01']] as const) {
        test(`早期スクリプト：キャッシュ "${stage}" → ${dir}/theme（core/theme.ts の規約と同じ対応）`, async ({ page }) => {
            if (stage) await seed(page, { 'lirmena.storyStage': stage });
            await page.route('**/story.json', (route) => route.abort());
            await mockThemeFiles(page);
            await page.goto('/lirmena/');
            await expect(img(page)).toHaveAttribute('src', new RegExp(`(^|/)${dir}/theme/hero-wide\\.avif$`));
            await expect(page.locator('#idx-hero-logo')).toHaveAttribute('src', new RegExp(`(^|/)${dir}/theme/logo\\.webp$`));
            await expect(page.locator('#idx-page-bg')).toHaveAttribute('src', new RegExp(`(^|/)${dir}/theme/page-bg\\.avif$`));
        });
    }

    // 素材が無い巻（完結の素材がまだ無い等）の代わり。早期スクリプトが src を入れる前に登録した error の処理を見る。
    // story.json を返さないので、index.ts は素材を差し替え直さない
    test('早期スクリプト：素材の取得に失敗したら、絵とロゴは第 1 巻の素材に替わり、背景は隠れる', async ({ page }) => {
        await seed(page, { 'lirmena.storyStage': '5' });
        await page.route('**/story.json', (route) => route.abort());
        await page.route('**/theme/*', (route: Route) => route.request().url().includes('/final/theme/')
            ? route.fulfill({ status: 404, body: '' })
            : route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1X1 }));
        await page.goto('/lirmena/');
        await expect(img(page)).toHaveAttribute('src', /(^|\/)vol01\/theme\/hero-wide\.avif$/);
        await expect(page.locator('#idx-hero-logo')).toHaveAttribute('src', /(^|\/)vol01\/theme\/logo\.webp$/);
        await expect(page.locator('#idx-page-bg')).toHaveJSProperty('hidden', true);
        // 代わりの絵が届いたら、読み込み中の表示が外れて絵が見える
        await expect(page.locator('html')).not.toHaveAttribute('data-hero-loading');
        await expect(img(page)).toBeVisible();
    });
    });

    test('廃止した表紙の URL のキャッシュ（lirmena.heroCard）は起動時に消える', async ({ page }) => {
        await seed(page, { 'lirmena.heroCard': 'vol01/vol01.avif' });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await expect(page.locator('#episodes-area .idx-vol-card').first()).toBeVisible();
        expect(await page.evaluate(() => localStorage.getItem('lirmena.heroCard'))).toBeNull();
    });
});

/*
 * 表紙ギャラリー（要件 06-7）。送るのはブラウザの横スクロールと scroll snap（#idx-hero-track）で、閲覧位置はスクロール位置
 * （scrollLeft / 幅）から求める。#idx-hero-img（先頭の枠）は常に今の stage の絵のまま。守りたいのは：
 *   (a) 未来の巻を見せない（ネタバレ）。枠も作らず、絵も取得しない
 *   (b) **閲覧位置と stage を混ぜない** — 過去の表紙を見てもロゴ・data-story-stage・favicon・lirmena.storyStage は
 *       今の stage のまま。ここが崩れると過去の表紙が次回の初期表示になり、ちらつき修正そのものが壊れる
 *   (c) **別の巻の絵が一瞬も見えない** — 開いてから落ち着くまで、作り直し・画面幅の変更でも先頭（今の stage）から動かない
 *   (d) 先読みは隣だけ（離れた巻の絵は取得しない）
 */

// stage 3（第3巻）になる 3 巻の fixture。早期スクリプトのキャッシュ "3" も vol03 を指す（2 巻の fixture の完結＝stage 3 は
// 早期スクリプトでは vol03 になって食い違うので、取得の数を数える検査はこちらを使う）
const FIXTURE_STORY3 = [
    ...FIXTURE_STORY,
    {
        volume: 3,
        epRange: [4, 4],
        afterword: { published: false },
        episodes: [
            { id: 4, title: '第4話', sections: [{ id: 1, published: true }, { id: 2, published: false }] },
        ],
    },
];
const READ_STAGE3 = ['01-02', '03-01'];

const track = (page: Page) => page.locator('#idx-hero-track');
const status = (page: Page) => page.locator('#idx-hero-status');
const dots = (page: Page) => page.locator('#idx-hero-dots button');
// i 番目（0 始まり）の枠の絵
const slideImg = (page: Page, i: number) => page.locator(`#idx-hero-track > .idx-hero-slide:nth-child(${i + 1}) > img`);
// スクロール位置から求めた閲覧位置（index.ts の _scrollPos と同じ式）
const scrollPos = (page: Page) => track(page).evaluate((el) => Math.round(el.scrollLeft / el.clientWidth));
// 止まった位置がちょうど枠の境目に揃っているか（スナップし終えたか）
const snapped = (page: Page) => track(page).evaluate((el) => Math.abs(el.scrollLeft - Math.round(el.scrollLeft / el.clientWidth) * el.clientWidth) < 2);

// 目次が組み上がり、絵が届くまで待つ（話の一覧が入ると縦のスクロールバーが出て幅が変わり、点の位置がずれる。
// その前に点を押すと外れることがある）
async function pageSettled(page: Page): Promise<void> {
    await expect(page.locator('#episodes-area .idx-vol-card').first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-hero-loading'))).toBe(false);
}

// browser.newContext で作った文脈には _fixtures.ts の初期化が掛からないので、同じものを入れる
async function newPageWith(browser: Browser, options: Parameters<Browser['newContext']>[0]): Promise<Page> {
    const ctx = await browser.newContext(options);
    const page = await ctx.newPage();
    useMacTab(page);
    await page.addInitScript(() => {
        try {
            localStorage.setItem('lirmena.tutorialSeen', '1');
            localStorage.setItem('lirmena.presetAsked', '1');
        } catch { /* noop */ }
    });
    return page;
}

// 開いた直後から毎フレーム（と 8ms ごと）、track の scrollLeft・枠の数と、ヒーローの中央に見えている枠の番号・その絵の src、
// track の見えている範囲に少しでも入っている枠の絵の src（vis。src の無い枠は "(なし)"）を集める（window.__heroFrames）。
// 中央の点はロゴの列・幕・後光が pointer-events: none なので枠の絵に当たる。vis はスクロール位置から求めるので、
// シートや確認が上に重なっていても数えられる。bfcache から戻ったとき（pageshow の persisted）は記録をやり直す
async function recordHeroFrames(page: Page): Promise<void> {
    await page.addInitScript(() => {
        type Frame = { sl: number; n: number; hit: number; src: string; vis: string[] };
        const frames: Frame[] = [];
        (window as unknown as { __heroFrames: Frame[] }).__heroFrames = frames;
        addEventListener('pageshow', (e) => {
            (window as unknown as { __persisted: boolean }).__persisted = e.persisted;
            if (e.persisted) frames.length = 0;
        });
        const tick = (): void => {
            const t = document.getElementById('idx-hero-track');
            const art = document.getElementById('idx-hero-art');
            if (t && art) {
                const r = art.getBoundingClientRect();
                const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                const slide = el?.closest('#idx-hero-track > .idx-hero-slide');
                const hit = slide ? Array.prototype.indexOf.call(t.children, slide) : -1;
                const src = el instanceof HTMLImageElement && slide ? el.getAttribute('src') ?? '' : '';
                const vis: string[] = [];
                const w = t.clientWidth;
                Array.from(t.children).forEach((c) => {
                    const left = (c as HTMLElement).offsetLeft;
                    if (left < t.scrollLeft + w - 1 && left + w > t.scrollLeft + 1) { const src = c.querySelector('img')?.getAttribute('src') ?? ''; vis.push(src !== '' ? src : '(なし)'); }
                });
                frames.push({ sl: t.scrollLeft, n: t.children.length, hit, src, vis });
            }
        };
        const onFrame = (): void => { tick(); requestAnimationFrame(onFrame); };
        requestAnimationFrame(onFrame);
        // Playwright の WebKit（Windows）は requestAnimationFrame がほとんど回らない（数秒で数フレーム。2026-11-30 に実測）。
        // 描画のフレームとは揃わないが、時計でも細かく集めて見落としを減らす
        setInterval(tick, 8);
    });
}
type HeroFrame = { sl: number; n: number; hit: number; src: string; vis: string[] };
// 読み上げ（#idx-hero-status）に書かれた文を全部集める（window.__statusLog）。途中の巻が一瞬でも書かれたかを見る
async function recordStatus(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const log: string[] = [];
        (window as unknown as { __statusLog: string[] }).__statusLog = log;
        document.addEventListener('DOMContentLoaded', () => {
            const el = document.getElementById('idx-hero-status');
            if (el) new MutationObserver(() => { log.push(el.textContent ?? ''); }).observe(el, { childList: true, characterData: true, subtree: true });
        });
    });
}
const statusLog = (page: Page) => page.evaluate(() => (window as unknown as { __statusLog: string[] }).__statusLog.slice());
// 止まった知らせ（scrollend）が無い環境にする（Safari 26.2 より前の代わり）。'onscrollend' in window を false にし、
// ブラウザが実際に送る scrollend も window の capture で止めて track に届かせない（属性を消しただけでは、
// addEventListener('scrollend') はそのまま動いてしまい、代わりの仕組みを通らない）
async function withoutScrollend(page: Page): Promise<void> {
    await page.addInitScript(() => {
        for (const o of [Window.prototype, Document.prototype, HTMLElement.prototype, Element.prototype, window, document] as object[]) {
            try { delete (o as Record<string, unknown>).onscrollend; } catch { /* noop */ }
        }
        addEventListener('scrollend', (e) => { e.stopImmediatePropagation(); }, { capture: true });
    });
}
const heroFrames = (page: Page) => page.evaluate(() => (window as unknown as { __heroFrames: HeroFrame[] }).__heroFrames.slice());

test.describe('目次のヒーロー：表紙ギャラリー', () => {
    test('stage 1（履歴が 1 枚）ではナビもドットも出ず、枠も 1 枚だけ', async ({ page }) => {
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await expect(page.locator('#episodes-area .idx-vol-card').first()).toBeVisible();

        await expect(page.locator('#idx-hero-older')).toBeHidden();
        await expect(page.locator('#idx-hero-newer')).toBeHidden();
        await expect(page.locator('#idx-hero-dots')).toBeHidden();
        await expect(page.locator('#idx-hero-track > .idx-hero-slide')).toHaveCount(1);
    });

    test('stage 2 では 2 枚を往復でき、両端で向きのボタンが disabled になる', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');

        const older = page.locator('#idx-hero-older');
        const newer = page.locator('#idx-hero-newer');
        await expect(img(page)).toHaveAttribute('src', /vol02\/theme\/hero-wide\.avif$/);
        await expect(dots(page)).toHaveCount(2);
        await expect(newer).toBeDisabled();
        await expect(older).toBeEnabled();
        // 開いた直後は読み上げない
        await expect(status(page)).toHaveText('');

        await older.click();
        await expect(status(page)).toHaveText('第1巻の表紙（2 / 2）');
        expect(await scrollPos(page)).toBe(1);
        expect(await snapped(page)).toBe(true);
        await expect(slideImg(page, 1)).toHaveAttribute('src', /vol01\/theme\/hero-wide\.avif$/);
        await expect(slideImg(page, 1)).toHaveAttribute('alt', '第1巻の表紙');
        await expect(older).toBeDisabled();
        await expect(newer).toBeEnabled();
        await expect(dots(page).nth(1)).toHaveAttribute('aria-current', 'true');
        // 先頭の枠（#idx-hero-img）は今の stage の絵のまま
        await expect(img(page)).toHaveAttribute('src', /vol02\/theme\/hero-wide\.avif$/);

        await newer.click();
        await expect(status(page)).toHaveText('第2巻の表紙（1 / 2）');
        expect(await scrollPos(page)).toBe(0);
        await expect(newer).toBeDisabled();
    });

    test('物語完結は final の絵を起点に、ドットで離れた巻へ直接移れる', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');

        await expect(img(page)).toHaveAttribute('src', /final\/theme\/hero-wide\.avif$/);
        await expect(dots(page)).toHaveCount(3);
        await expect(dots(page).nth(0)).toHaveAttribute('aria-label', '完結の表紙');
        await dots(page).nth(2).click();
        // 押した瞬間に点が替わる（スクロールの途中の枠で揺れない）
        await expect(dots(page).nth(2)).toHaveAttribute('aria-current', 'true');
        await expect(status(page)).toHaveText('第1巻の表紙（3 / 3）');
        expect(await scrollPos(page)).toBe(2);
        await expect(slideImg(page, 2)).toHaveAttribute('src', /vol01\/theme\/hero-wide\.avif$/);
    });

    test('未来の巻の絵は DOM にもリクエストにも出ない', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        const heroes = collectHeroRequests(page);
        await page.goto('/lirmena/');

        await page.locator('#idx-hero-older').click();
        await expect(status(page)).toHaveText('第1巻の表紙（2 / 2）');
        // 枠は今の stage から第1巻までの 2 枚だけ。どの絵の src にも完結（final）が無い
        await expect(page.locator('#idx-hero-track > .idx-hero-slide')).toHaveCount(2);
        const srcs = await page.locator('#idx-hero-track img').evaluateAll((els) => els.map((e) => e.getAttribute('src') ?? ''));
        expect(srcs.some((u) => u.includes('/final/'))).toBe(false);
        expect(heroes.some((u) => u.includes('/final/'))).toBe(false);
    });

    // 壊すと落ちる：_currentPos が行き先（_pending）を見ず今の位置だけを返す → 2 回押しても 1 枚しか進まない
    test('送りボタンの連打：動き出す前に 2 回押せば 2 枚進み、3 回押しても端（3 / 3）で止まる', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        await expect(dots(page)).toHaveCount(3);

        // Playwright の click() は 1 回ごとに落ち着くのを待つので、同じタスクで続けて押して「動き出す前の 2 回目」を作る
        const press = (n: number) => page.evaluate((times) => {
            const b = document.getElementById('idx-hero-older') as HTMLButtonElement;
            for (let i = 0; i < times; i++) b.click();
        }, n);
        await press(2);
        await expect(status(page)).toHaveText('第1巻の表紙（3 / 3）');
        expect(await scrollPos(page)).toBe(2);
        // 先頭へ戻ってから 3 回：範囲を出ずに端で止まる
        await page.locator('#idx-hero-dots button').nth(0).click();
        await expect(status(page)).toHaveText('完結の表紙（1 / 3）');
        await press(3);
        await expect(status(page)).toHaveText('第1巻の表紙（3 / 3）');
        expect(await scrollPos(page)).toBe(2);
        await expect(page.locator('#idx-hero-older')).toBeDisabled();
    });

    // 壊すと落ちる：_goHero の「既にその位置にいる」枝で瞬時の scrollTo を打たない → 前の送りがそのまま着いて別の巻に止まる
    // （3 ブラウザとも落ちた）。_settle の「行き先に着いていない知らせは捨てる」だけを外しても、この検査は落ちない
    // （それは scrollend が無い検査が見る。安定しては落ちない）。Playwright の WebKit は requestAnimationFrame が
    // ほとんど回らず、点の揺れは見えにくい＝点の揺れは Chromium・Firefox が見張る
    test('押し直し：動き出す前に反対向きを押すと、元の巻に留まり、読み上げに途中の巻が出ない', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await recordStatus(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        await expect(dots(page)).toHaveCount(3);

        // 位置 0：→（前の巻へ）の直後に ←。ボタンでは作れない：「次の巻」は位置 0 では disabled で、行き先に着いて
        // 止まるまで押せるようにならない（disabled は止まってから直す）。キーは disabled に関係なく届く
        // 同じタスクの中で → と ←（キーを 1 つずつ送ると、その間に滑り始めてしまう）
        await dots(page).nth(0).evaluate((b) => {
            for (const key of ['ArrowRight', 'ArrowLeft']) b.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        });
        await page.waitForTimeout(1200);
        expect(await scrollPos(page)).toBe(0);
        expect(await snapped(page)).toBe(true);
        await expect(dots(page).nth(0)).toHaveAttribute('aria-current', 'true');
        expect(await statusLog(page)).toEqual([]);

        // 位置 1：← の直後に →（キーボード）
        await dots(page).nth(1).click();
        await expect(status(page)).toHaveText('第2巻の表紙（2 / 3）');
        // 同じタスクの中で ← と →（キーを 1 つずつ送ると、その間に滑り始めてしまう）
        await dots(page).nth(1).evaluate((b) => {
            for (const key of ['ArrowLeft', 'ArrowRight']) b.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        });
        await page.waitForTimeout(1200);
        expect(await scrollPos(page)).toBe(1);
        expect(await snapped(page)).toBe(true);
        await expect(dots(page).nth(1)).toHaveAttribute('aria-current', 'true');
        expect((await statusLog(page)).filter((t) => t && t !== '第2巻の表紙（2 / 3）')).toEqual([]);
    });

    // 時間に頼らずに見分ける：同じタスクの中で「前の巻」→ 指を置く（pointerdown・touch）→ スクロールさせずにもう 1 回「前の巻」。
    // 行き先を捨てていれば、2 回目は今の位置（先頭）から測って第2巻（2 / 3）。捨てていなければ、残った行き先（第2巻）から
    // 測って第1巻（3 / 3）。見切りのタイマー（SETTLE_GIVE_UP_MS）は 2 回目の押す前には切れないので、結果を左右しない。
    // 壊すと落ちる：track の pointerdown（マウス以外）で行き先を捨てない
    test('送っている途中で指を置いたら、行き先は捨てて、今の位置から測る', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        await expect(dots(page)).toHaveCount(3);

        await page.evaluate(() => {
            const t = document.getElementById('idx-hero-track');
            if (!t) throw new Error('idx-hero-track が無い');
            const older = document.getElementById('idx-hero-older') as HTMLButtonElement;
            older.click();
            t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
            older.click();
        });
        await expect(status(page)).toHaveText('第2巻の表紙（2 / 3）');
        await page.waitForTimeout(500);
        await expect(status(page)).toHaveText('第2巻の表紙（2 / 3）');
    });

    // 横に動かす意図の無い入力（絵の上の縦のホイール・マウスのクリック）では行き先を捨てない。横のホイールでは捨てる。
    // 見分け方は上の検査と同じ（2 回目の「前の巻」がどこから測られるか）＝結果（着いた巻）だけを見る。
    // どの入力が「横に動かす意図」かの判定そのものは core/scroll-intent.test.ts（単体テスト）が見る。
    // 押した後の点の移り変わり（途中経過）は見ない（2026-12-03 に外した。WebKit で途中に先頭の点が一瞬付いて揺れた。
    // 作者の決定は計画 plans/2026-12-02-check-gates-hardening.md の 2-9）。
    // 壊すと落ちる：index.ts で判定を通さずに捨てる（前半が落ちる）／横の wheel で捨てない（後半が落ちる）
    test('縦のホイール・マウスのクリックでは行き先を捨てず、横のホイールでは捨てる', async ({ page, browserName }) => {
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        await expect(dots(page)).toHaveCount(3);

        // 前半：縦の wheel と mouse の pointerdown の後でも行き先は残っている：同じタスクで押した 2 回目は行き先から測る
        await page.evaluate(() => {
            const t = document.getElementById('idx-hero-track');
            if (!t) throw new Error('idx-hero-track が無い');
            const older = document.getElementById('idx-hero-older') as HTMLButtonElement;
            older.click();
            t.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 120 }));
            t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
            older.click();
        });
        await expect(status(page)).toHaveText('第1巻の表紙（3 / 3）');

        // 後半：横の wheel（deltaX）では捨てる＝2 回目は行き先ではなく、押す直前の実際の位置から測る。
        // Chromium・Firefox では位置はまだ先頭（0）＝第2巻（2 / 3）に着く。捨てなければ行き先（第2巻）から測って第1巻（3 / 3）。
        // **WebKit は見分けられない**：送りの滑りの途中に wheel が届くと、合成した wheel でも滑りを行き先まで一気に進める
        // （同じタスクの中で scrollLeft が 0 → 1280 になる。2026-11-30 に Playwright の WebKit で実測。Chromium・Firefox は 0 のまま）。
        // 実際の位置が行き先と同じになるので、捨てても捨てなくても 2 回目は同じ所から測られ、どちらも第1巻に着く。
        // サイトの動き（実際の位置から測る）は正しいので、WebKit では期待をその位置から決め、見分けは Chromium・Firefox に任せる
        await page.locator('#idx-hero-dots button').nth(0).click();
        await expect(status(page)).toHaveText('完結の表紙（1 / 3）');
        await expect.poll(() => scrollPos(page)).toBe(0);
        const at = await page.evaluate(() => {
            const t = document.getElementById('idx-hero-track');
            if (!t) throw new Error('idx-hero-track が無い');
            const older = document.getElementById('idx-hero-older') as HTMLButtonElement;
            older.click();
            t.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaX: 120 }));
            const pos = Math.round(t.scrollLeft / t.clientWidth);
            older.click();
            return pos;
        });
        if (browserName === 'webkit') {
            test.info().annotations.push({ type: 'WebKit', description: `横の wheel で滑りが行き先まで進んだ（位置 ${at}）＝捨てたかは見分けられない` });
        } else {
            expect(at).toBe(0);
        }
        const expected = required(['完結の表紙（1 / 3）', '第2巻の表紙（2 / 3）', '第1巻の表紙（3 / 3）'][Math.min(at + 1, 2)], '次の表紙の表示');
        await expect(status(page)).toHaveText(expected);
        await page.waitForTimeout(500);
        await expect(status(page)).toHaveText(expected);
    });

    // 壊すと落ちる：_goHero と _settle の見切り（SETTLE_GIVE_UP_MS）を外す → 行き先の点・古いボタンの状態のまま残る
    test('送りが行き先に着かないまま止まったら、待ち続けず、着いた先を今いる所として受け入れる', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        await expect(dots(page)).toHaveCount(3);

        // 「前の巻」（行き先は第2巻）を押した直後に、読者の操作なしで送りを取り消す（同じ位置への瞬時の scrollTo）。
        // 絵が届いてブラウザが揃え直したときなどに、送りが行き先の手前で止まるのと同じ状態。押した直後の点（行き先）を返す
        const right = await page.evaluate(() => {
            const t = document.getElementById('idx-hero-track');
            if (!t) throw new Error('idx-hero-track が無い');
            (document.getElementById('idx-hero-older') as HTMLButtonElement).click();
            t.scrollTo({ left: 0, behavior: 'instant' });
            const current = document.querySelector<HTMLElement>('#idx-hero-dots button[aria-current="true"]');
            if (!current) throw new Error('現在の点（aria-current=true）が無い');
            return Number(current.dataset.pos);
        });
        // 押した瞬間は行き先の点
        expect(right).toBe(1);
        // しばらくすると（見切り）、今いる所（先頭）の点へ戻る。読み上げには何も出ない（止まった位置は前と同じ）
        await expect(dots(page).nth(0)).toHaveAttribute('aria-current', 'true');
        await expect(dots(page).nth(1)).toHaveAttribute('aria-current', 'false');
        await expect(status(page)).toHaveText('');
        await expect(page.locator('#idx-hero-older')).toBeEnabled();
        await expect(page.locator('#idx-hero-newer')).toBeDisabled();
        // 次の「前の巻」は今いる所から 1 枚（古い行き先から測ると 2 枚先の第1巻へ行く）
        await page.locator('#idx-hero-older').click();
        await expect(status(page)).toHaveText('第2巻の表紙（2 / 3）');
    });

    test('過去の表紙を見ても stage 由来の状態（ロゴ・data-story-stage・favicon・キャッシュ）は動かない', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await expect(img(page)).toHaveAttribute('src', /vol02\/theme\/hero-wide\.avif$/);
        const faviconBefore = await page.locator('#app-favicon').getAttribute('href');

        await page.locator('#idx-hero-older').click();
        await expect(status(page)).toHaveText('第1巻の表紙（2 / 2）');

        await expect(page.locator('#idx-hero-logo')).toHaveAttribute('src', /vol02\/theme\/logo\.webp$/);
        await expect(page.locator('html')).toHaveAttribute('data-story-stage', '2');
        expect(await page.locator('#app-favicon').getAttribute('href')).toBe(faviconBefore);
        expect(await page.evaluate(() => localStorage.getItem('lirmena.storyStage'))).toBe('2');
        // 空気（PC）の背景は、いま見えている表紙の絵
        await expect.poll(() => page.locator('#idx-hero-ext').evaluate((el) => el.style.getPropertyValue('--art-url'))).toMatch(/vol01\/theme\/hero-wide\.avif/);
    });

    // 押す前に見ていたのは第2巻（位置 1）。作り直し後の今の stage は第1巻で、枠は 1 枚・先頭・第1巻の絵になる。
    // 作り直しの途中のフレームは見ない（2026-12-03 に外した。全フレームを記録して「完結の絵が挟まらない」を見ていたが、
    // WebKit で揺れた。挟まるのは到達済みの完結の表紙でネタバレではなく、守っている処理（_rebuildHeroGallery の
    // 「先頭へ戻す」）を消してもその検査は落ちなかった。作者の決定は計画 plans/2026-12-02-check-gates-hardening.md の 2-9）。
    // 「先頭へ戻す」を残している理由は design/modules/index.md の表紙ギャラリーの節（「作り直し」の項）
    test('「読破を消す」で履歴が縮退し、閲覧位置も今の stage へ戻る', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        await dots(page).nth(1).click();
        await expect(status(page)).toHaveText('第2巻の表紙（2 / 3）');

        await page.locator('#idx-btn-settings').click();
        await page.locator('.settings-action', { hasText: '読破を消す' }).click();
        await page.locator('#confirm-dialog').getByRole('button', { name: '削除する' }).click();
        await page.locator('#settings-popup').getByRole('button', { name: '閉じる' }).click();

        await expect(page.locator('#idx-hero-older')).toBeHidden();
        await expect(page.locator('#idx-hero-dots')).toBeHidden();
        await expect(page.locator('#idx-hero-track > .idx-hero-slide')).toHaveCount(1);
        await expect(img(page)).toHaveAttribute('src', /vol01\/theme\/hero-wide\.avif$/);
        await expect(page.locator('#idx-hero-logo')).toHaveAttribute('src', /vol01\/theme\/logo\.webp$/);
        expect(await track(page).evaluate((el) => el.scrollLeft)).toBe(0);
        // 作り直しの読み上げはしない
        await expect(status(page)).toHaveText('');
    });

    test('開いてから落ち着くまで、画面幅を変えても、別の巻の絵が一瞬も見えない（scrollLeft は 0 のまま）', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2), 'lirmena.storyStage': '2' });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await recordHeroFrames(page);
        await page.goto('/lirmena/');
        await expect(dots(page)).toHaveCount(2);
        // 落ち着いて隣の絵が入るまで待つ
        await expect(slideImg(page, 1)).toHaveAttribute('src', /vol01\/theme\/hero-wide\.avif$/, { timeout: 5000 });
        // 画面幅を変える（PC の組み方 → スマホの組み方 → PC）
        await page.setViewportSize({ width: 600, height: 800 });
        await page.waitForTimeout(300);
        await page.setViewportSize({ width: 1100, height: 700 });
        await page.waitForTimeout(300);

        const frames = await heroFrames(page);
        // 中央の絵を見られたフレームがある（検査が空回りしていない）。読み込み中は印（#idx-hero-loading）が中央を覆うので
        // 枠に当たらない（hit -1）
        expect(frames.length).toBeGreaterThan(20);
        expect(frames.filter((f) => f.hit === 0).length).toBeGreaterThan(5);
        expect(Math.max(...frames.map((f) => f.sl))).toBe(0);
        expect(frames.filter((f) => f.hit > 0)).toEqual([]);
        // 中央に見えている絵は、いつも今の stage（第2巻）の絵
        expect(frames.filter((f) => f.src && !f.src.endsWith("vol02/theme/hero-wide.avif"))).toEqual([]);
        await expect(status(page)).toHaveText('');
    });

    test('横にスクロールすると（指・トラックパッドの代わりに scrollTo）、点・ボタン・読み上げが追随する', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await expect(dots(page)).toHaveCount(2);

        await track(page).evaluate((el) => { el.scrollTo({ left: el.clientWidth, behavior: 'instant' }); });
        await expect(status(page)).toHaveText('第1巻の表紙（2 / 2）');
        await expect(dots(page).nth(1)).toHaveAttribute('aria-current', 'true');
        await expect(dots(page).nth(0)).toHaveAttribute('aria-current', 'false');
        await expect(page.locator('#idx-hero-older')).toBeDisabled();
        await expect(page.locator('#idx-hero-newer')).toBeEnabled();
        await expect(slideImg(page, 1)).toHaveAttribute('src', /vol01\/theme\/hero-wide\.avif$/);

        // 枠の途中で離しても、スナップでどちらかの枠に揃う（ここでは 3 割＝先頭へ戻る）
        await track(page).evaluate((el) => { el.scrollTo({ left: el.clientWidth * 0.3, behavior: 'instant' }); });
        await expect(status(page)).toHaveText('第2巻の表紙（1 / 2）');
        await expect.poll(() => snapped(page)).toBe(true);
        expect(await scrollPos(page)).toBe(0);
    });

    test('ロゴの上からでも横のホイールで送れて、読み始めるボタンは押せる', async ({ page, browserName }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await expect(dots(page)).toHaveCount(2);
        await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-hero-loading'))).toBe(false);

        const hit = await page.evaluate(() => {
            const center = (id: string) => {
                const rEl = document.getElementById(id);
                if (!rEl) throw new Error('id が無い');
                const r = rEl.getBoundingClientRect();
                return [r.left + r.width / 2, r.top + r.height / 2] as const;
            };
            // ロゴの中央に当たるのは枠の側（ロゴは指とマウスを素通しする）
            const [lx, ly] = center('idx-hero-logo');
            const onLogo = document.elementFromPoint(lx, ly);
            const [cx, cy] = center('idx-cta-btn');
            const onCta = document.elementFromPoint(cx, cy);
            return {
                logo: [lx, ly],
                logoHitsTrack: !!onLogo?.closest('#idx-hero-track'),
                ctaHitsButton: !!onCta?.closest('#idx-cta-btn'),
            };
        });
        expect(hit.logoHitsTrack).toBe(true);
        expect(hit.ctaHitsButton).toBe(true);

        // ロゴの上で横にホイールを回す（トラックパッドの横の払いと同じ wheel の deltaX）。
        // Playwright の WebKit（Windows）は wheel を要素へ届けない（2026-11-30 に実測。toc-page.spec.ts のホイールの検査も
        // WebKit では _browser-gaps.ts に載っている）ので、ここから先は WebKit では見ない。
        // 1 回で幅の半分を超えるだけ回す：Chromium は 1 回の wheel を「その位置からいちばん近い枠」へ揃える（400px では先頭へ戻る）
        if (browserName === 'webkit') {
            test.info().annotations.push({ type: '一部を飛ばした', description: 'Playwright の WebKit は wheel を要素へ届けない' });
            return;
        }
        await page.mouse.move(required(hit.logo[0], 'ロゴの x'), required(hit.logo[1], 'ロゴの y'));
        await page.mouse.wheel(Math.ceil((page.viewportSize()?.width ?? 1280) * 0.6), 0);
        await expect(status(page)).toHaveText('第1巻の表紙（2 / 2）');
        await expect.poll(() => snapped(page)).toBe(true);
        expect(await scrollPos(page)).toBe(1);
        // 縦のホイールはページのスクロールへ渡る（ヒーローの中で止まらない）。
        // Firefox は続けて回したホイールを直前と同じ箱へ送る（wheel transaction。約 1.5 秒）＝横に回した直後の縦は
        // track に行って何も動かない。実機でも同じ。時間を決め打ちせず、ページが動くまで回し続けて見る
        await expect.poll(async () => {
            await page.mouse.wheel(0, 300);
            return page.evaluate(() => scrollY);
        }, { timeout: 8000, intervals: [250] }).toBeGreaterThan(0);
    });

    test('落ち着いたら隣（1 つ前の巻）の絵だけを先読みし、離れた巻・未来の巻の絵は取得しない', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE3), 'lirmena.storyStage': '3' });
        await mockStoryJson(page, FIXTURE_STORY3);
        await mockThemeFiles(page);
        const heroes = collectHeroRequests(page);
        await page.goto('/lirmena/');
        await expect(img(page)).toHaveAttribute('src', /vol03\/theme\/hero-wide\.avif$/);
        await expect(dots(page)).toHaveCount(3);
        await expect.poll(() => heroes.some((u) => u.includes('/vol02/theme/hero-wide.avif')), { timeout: 5000 }).toBe(true);
        await page.waitForTimeout(1000);

        // 取得したのは今の巻（第3巻）と隣（第2巻）だけ。第1巻・完結（未来）は取得しない
        const got = new Set(heroes.map((u) => /\/(vol\d\d|final)\/theme\//.exec(u)?.[1]));
        expect([...got].sort()).toEqual(['vol02', 'vol03']);
        await expect(slideImg(page, 2)).not.toHaveAttribute('src', /./);
    });

    test('遅い回線：隣の絵が届く前に送っても、枠の地に今の絵をぼかして敷く（黒い板を見せない。R17）', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2) });
        await mockStoryJson(page, FIXTURE_STORY);
        // 隣（第1巻）の絵は、検査が「届けてよい」と合図するまで返さない。
        // 以前は 6 秒遅らせていたが、CI の遅い runner（macOS）では送るまでの準備に 6 秒以上かかり、送った時点で絵が届いていて
        // 地を敷く場面が作れなかった（2026-12-03 の 7 回目の CI）
        let deliver = (): void => undefined;
        const gate = new Promise<void>((resolve) => { deliver = resolve; });
        await mockThemeFiles(page, { match: '/vol01/theme/hero-wide', until: gate });
        try {
            // 既定の goto は load まで待つ。隣の絵の先読みが load より前に始まると、届くまで（合図まで）待ってしまう
            await page.goto('/lirmena/', { waitUntil: 'domcontentloaded' });
            await expect(img(page)).toHaveAttribute('src', /vol02\/theme\/hero-wide\.avif$/);
            await expect(dots(page)).toHaveCount(2);

            await page.locator('#idx-hero-older').click();
            // 過去の巻の枠の地（::before）に、今の巻（第2巻）の絵が敷かれている
            await expect.poll(() => slideImg(page, 1).evaluate((im) => {
                const parent = im.parentElement;
                if (!parent) throw new Error('絵の親要素が無い');
                return getComputedStyle(parent, '::before').backgroundImage;
            }))
                .toMatch(/vol02\/theme\/hero-wide\.avif/);
            // 先頭の枠には敷かない
            expect(await img(page).evaluate((im) => {
                const parent = im.parentElement;
                if (!parent) throw new Error('絵の親要素が無い');
                return getComputedStyle(parent, '::before').content;
            })).toBe('none');
            await expect(status(page)).toHaveText('第1巻の表紙（2 / 2）');
            // 届いたら地は消える
            deliver();
            await expect.poll(() => slideImg(page, 1).evaluate((im) => {
                const parent = im.parentElement;
                if (!parent) throw new Error('絵の親要素が無い');
                return getComputedStyle(parent, '::before').content;
            })).toBe('none');
        } finally {
            // 途中で落ちても、ページを閉じる前に返しておく（返さないまま閉じると、模擬の応答が閉じたページに返って騒ぐ）
            deliver();
        }
    });

    test('キーボード：ドットや送りボタンで移っても、フォーカスはヒーローの中に留まり ← → で続けて移れる', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await expect(img(page)).toHaveAttribute('src', /final\/theme\/hero-wide\.avif$/);

        await dots(page).nth(1).focus();
        await page.keyboard.press('Enter');
        await expect(status(page)).toHaveText('第2巻の表紙（2 / 3）');
        // ドットは作り直さない＝押したドットにフォーカスが残る
        await expect(dots(page).nth(1)).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(status(page)).toHaveText('第1巻の表紙（3 / 3）');

        // 端まで来て押せなくなったボタンからは、反対向きのボタンへ移る
        await page.locator('#idx-hero-newer').focus();
        await page.keyboard.press('Enter');
        await expect(status(page)).toHaveText('第2巻の表紙（2 / 3）');
        await page.keyboard.press('Enter');
        await expect(status(page)).toHaveText('完結の表紙（1 / 3）');
        await expect(page.locator('#idx-hero-older')).toBeFocused();
        // 横スクロールの領域は Tab の止まり先にしない
        await expect(track(page)).toHaveAttribute('tabindex', '-1');
    });

    test('過去の表紙を見ている最中に画面幅を変えても、同じ巻に留まる（スナップ）', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        await dots(page).nth(1).click();
        await expect(status(page)).toHaveText('第2巻の表紙（2 / 3）');

        for (const size of [{ width: 1000, height: 700 }, { width: 600, height: 800 }, { width: 1280, height: 720 }]) {
            await page.setViewportSize(size);
            await expect.poll(() => snapped(page)).toBe(true);
            expect(await scrollPos(page)).toBe(1);
        }
        await expect(dots(page).nth(1)).toHaveAttribute('aria-current', 'true');
        await expect(status(page)).toHaveText('第2巻の表紙（2 / 3）');
    });

    test('点の押せる箱：PC は 24×24 以上、指の端末は 44×44 以上で、隣の点と重ならない', async ({ page, browser, browserName }) => {
        // 箱の大きさと、箱の縁の内側 1px がその点自身に当たるか（隣の箱が上に重なっていないか）
        const measure = (p: Page) => p.locator('#idx-hero-dots button').evaluateAll((els) => els.map((b) => {
            const r = b.getBoundingClientRect();
            const cy = r.top + r.height / 2;
            const cx = r.left + r.width / 2;
            const edges: [number, number][] = [[r.left + 1, cy], [r.right - 1, cy], [cx, r.top + 1], [cx, r.bottom - 1]];
            return { w: r.width, h: r.height, own: edges.every(([x, y]) => document.elementFromPoint(x, y) === b) };
        }));

        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await expect(dots(page)).toHaveCount(3);
        await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-hero-loading'))).toBe(false);
        for (const d of await measure(page)) {
            expect(d.w).toBeGreaterThanOrEqual(24);
            expect(d.h).toBeGreaterThanOrEqual(24);
            expect(d.own).toBe(true);
        }

        // 指の端末（Firefox は isMobile を受けないので hasTouch と幅だけ）
        const phone = await newPageWith(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: browserName !== 'firefox' });
        try {
        await seed(phone, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(phone, FIXTURE_STORY);
        await mockThemeFiles(phone);
        await phone.goto('/lirmena/');
        await expect(phone.locator('#idx-hero-dots button')).toHaveCount(3);
        await expect.poll(() => phone.evaluate(() => document.documentElement.hasAttribute('data-hero-loading'))).toBe(false);
        for (const d of await measure(phone)) {
            expect(d.w).toBeGreaterThanOrEqual(44);
            expect(d.h).toBeGreaterThanOrEqual(44);
            expect(d.own).toBe(true);
        }
        // スマホの幅でもロゴの上は枠の側に当たる
        expect(await phone.evaluate(() => {
            const rEl = document.getElementById('idx-hero-logo');
            if (!rEl) throw new Error('idx-hero-logo が無い');
            const r = rEl.getBoundingClientRect();
            return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('#idx-hero-track');
        })).toBe(true);
        } finally {
            await phone.context().close();
        }
    });

    test('ホバーできない端末（1024px 幅）：送りボタンは見えず押せず、キーボードで止まると見えて押せる', async ({ browser, browserName }) => {
        test.skip(browserName === 'firefox', 'Firefox は isMobile を受けず、hover: none を作れない');
        const page = await newPageWith(browser, { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });
        try {
        await seed(page, { read: JSON.stringify(READ_STAGE2) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await expect(dots(page)).toHaveCount(2);
        expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true);

        const older = page.locator('#idx-hero-older');
        await expect(older).toBeEnabled();
        await expect(older).toHaveCSS('opacity', '0');
        await expect(older).toHaveCSS('pointer-events', 'none');
        // キーボードで止まる（Tab で送りボタンまで進む）と見えて押せる
        for (let i = 0; i < 30 && !(await older.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
        await expect(older).toBeFocused();
        await expect(older).toHaveCSS('opacity', '1');
        await expect(older).toHaveCSS('pointer-events', 'auto');
        await page.keyboard.press('Enter');
        await expect(status(page)).toHaveText('第1巻の表紙（2 / 2）');
        // スクロールでも表紙が移る（払う操作の代わり）
        await track(page).evaluate((el) => { el.scrollTo({ left: 0, behavior: 'instant' }); });
        await expect(status(page)).toHaveText('第2巻の表紙（1 / 2）');
        } finally {
            await page.context().close();
        }
    });

    // 壊すと落ちる：止まった知らせを scrollend だけで受ける（代わりの「scroll が 150ms 来ない」を外す）→ 読み上げもボタンも直らない。
    // 代わりの仕組みは、滑っている途中で scroll が 150ms 空くと止まった扱いになる（Playwright の WebKit は scroll が間遠い）。
    // そのとき _settle が「行き先に着いていない知らせ」を捨てないと、読み上げに途中の巻が出る
    test('scrollend が無いブラウザ：点で送ると、着いたら読み上げとボタンが直り、スクロールにも点が追随する', async ({ page }) => {
        await withoutScrollend(page);
        await recordStatus(page);
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        expect(await page.evaluate(() => 'onscrollend' in window)).toBe(false);

        await dots(page).nth(2).click();
        await expect(status(page)).toHaveText('第1巻の表紙（3 / 3）');
        await expect(page.locator('#idx-hero-older')).toBeDisabled();
        await expect(page.locator('#idx-hero-newer')).toBeEnabled();
        expect(await statusLog(page)).toEqual(['第1巻の表紙（3 / 3）']);
        await track(page).evaluate((el) => { el.scrollTo({ left: el.clientWidth, behavior: 'instant' }); });
        await expect(dots(page).nth(1)).toHaveAttribute('aria-current', 'true');
        await expect(status(page)).toHaveText('第2巻の表紙（2 / 3）');
        await expect(page.locator('#idx-hero-older')).toBeEnabled();
    });

    // 壊すと落ちる：絵の load で枠に data-loaded を付けない（か、CSS の :not([data-loaded]) を外す）→ 届いた後も地が残る
    test('過去の巻の枠の地は、絵が届いたら消える（先頭の枠と同じ見え方になる）', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        await expect(slideImg(page, 1)).toHaveAttribute('src', /vol01\/theme\/hero-wide\.avif$/, { timeout: 5000 });
        await expect.poll(() => slideImg(page, 1).evaluate((im) => (im as HTMLImageElement).complete)).toBe(true);
        await expect.poll(() => slideImg(page, 1).evaluate((im) => {
            const parent = im.parentElement;
            if (!parent) throw new Error('絵の親要素が無い');
            return getComputedStyle(parent, '::before').content;
        })).toBe('none');
    });

    // 壊すと落ちる：keydown で修飾キーを見ない → Alt+→ で表紙が送られる
    test('修飾キーつきの ← →（Alt+→ など）では表紙を動かさない（ブラウザの「戻る」「進む」を奪わない）', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_STAGE2) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        await expect(dots(page)).toHaveCount(2);
        // 絵をクリックしたときと同じく、track にフォーカスがある
        await track(page).focus();
        for (const mod of ['Alt', 'Control', 'Shift']) {
            const prevented = await track(page).evaluate((el, m) => {
                const e = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, altKey: m === 'Alt', ctrlKey: m === 'Control', shiftKey: m === 'Shift' });
                el.dispatchEvent(e);
                return e.defaultPrevented;
            }, mod);
            expect(prevented, `${mod}+→ を奪った`).toBe(false);
        }
        await page.waitForTimeout(800);
        expect(await scrollPos(page)).toBe(0);
        await expect(status(page)).toHaveText('');
        // 修飾キーなしなら送る
        await page.keyboard.press('ArrowRight');
        await expect(status(page)).toHaveText('第1巻の表紙（2 / 2）');
    });

    // 表紙が 2 枚以上のときだけ、全部の枠に「スライド」の名前を付ける。1 枚のとき（第1巻の読者・「読破を消す」で縮んだとき）は
    // 付けない（「1 / 1 スライド」と読ませない。ボタンも点も出さないのと揃える）。
    // 壊すと落ちる：_rebuildHeroGallery で枠に名前を付けない／1 枚のときに外さない
    test('枠の名前：2 枚以上なら role="group"・aria-roledescription="スライド"・「i / n」、1 枚なら付けない', async ({ page }) => {
        await seed(page, { read: JSON.stringify(READ_COMPLETED) });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await pageSettled(page);
        const names = (p: Page) => p.locator('#idx-hero-track > .idx-hero-slide').evaluateAll((els) => els.map((e) => [e.getAttribute('role'), e.getAttribute('aria-roledescription'), e.getAttribute('aria-label')]));
        expect(await names(page)).toEqual([['group', 'スライド', '1 / 3'], ['group', 'スライド', '2 / 3'], ['group', 'スライド', '3 / 3']]);
        // 過去の枠を読み上げから隠さない
        expect(await page.locator('#idx-hero-track [aria-hidden="true"]').count()).toBe(0);

        // 「読破を消す」で 1 枚に縮むと外れる
        await page.locator('#idx-btn-settings').click();
        await page.locator('.settings-action', { hasText: '読破を消す' }).click();
        await page.locator('#confirm-dialog').getByRole('button', { name: '削除する' }).click();
        await page.locator('#settings-popup').getByRole('button', { name: '閉じる' }).click();
        await expect(page.locator('#idx-hero-track > .idx-hero-slide')).toHaveCount(1);
        expect(await names(page)).toEqual([[null, null, null]]);

        // 初めから 1 枚（第1巻の読者）でも付かない
        const one = await page.context().newPage();
        try {
            await mockStoryJson(one, FIXTURE_STORY);
            await mockThemeFiles(one);
            await one.goto('/lirmena/');
            await expect(one.locator('#episodes-area .idx-vol-card').first()).toBeVisible();
            await expect(one.locator('#idx-hero-track > .idx-hero-slide')).toHaveCount(1);
            await expect(one.locator('#idx-hero-dots')).toBeHidden();
            expect(await names(one)).toEqual([[null, null, null]]);
        } finally {
            await one.close();
        }
    });

    // 再読み込みしたとき・別のページから戻ったとき、ブラウザがスクロール領域の位置を戻して過去の表紙から始まらない
    // （閲覧位置は覚えない＝目次を開き直すと必ず今の stage の絵から）。これを防ぐ JS は持っていない：
    // Playwright の 3 ブラウザでは、ブラウザが位置を戻さなかった（_rebuildHeroGallery の「先頭へ戻す」を外しても落ちなかった）。
    // ここはその事実の見張り（ブラウザが位置を戻すようになったら赤になる）。bfcache で戻ったときは見た目が離れたときのまま
    // （design/modules/index.md の表紙ギャラリーの節）なので、そのときは飛ばす
    for (const how of ['再読み込み', '別のページへ行って戻る'] as const) {
        test(`${how}：過去の表紙を見ていても、今の stage の絵から始まる`, async ({ page }) => {
            // 3 巻の fixture（stage 3＝vol03）：2 巻の完結（stage 3）は早期スクリプトのキャッシュ "3" で vol03 になり、
            // 開き直した直後の先頭の絵が今の stage の絵と食い違う
            await seed(page, { read: JSON.stringify(READ_STAGE3) });
            await mockStoryJson(page, FIXTURE_STORY3);
            await mockThemeFiles(page);
            await recordHeroFrames(page);
            await page.goto('/lirmena/');
            await pageSettled(page);
            await dots(page).nth(2).click();
            await expect(status(page)).toHaveText('第1巻の表紙（3 / 3）');

            if (how === '再読み込み') {
                await page.reload();
            } else {
                await page.goto('/lirmena/glossary.html');
                await page.goBack();
            }
            await expect(dots(page)).toHaveCount(3);
            await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-hero-loading'))).toBe(false);
            await page.waitForTimeout(600);
            const persisted = await page.evaluate(() => (window as unknown as { __persisted?: boolean }).__persisted ?? false);
            test.info().annotations.push({ type: 'bfcache', description: String(persisted) });
            test.skip(how === '別のページへ行って戻る' && persisted, 'bfcache で戻った：仕様は離れたときの見た目のまま（design/modules/index.md の表紙ギャラリーの節）');
            const frames = await heroFrames(page);
            expect(frames.length).toBeGreaterThan(5);
            expect(Math.max(...frames.map((f) => f.sl))).toBe(0);
            expect(frames.flatMap((f) => f.vis).filter((u) => u !== '(なし)' && !u.endsWith("vol03/theme/hero-wide.avif"))).toEqual([]);
            expect(await scrollPos(page)).toBe(0);
            await expect(dots(page).nth(0)).toHaveAttribute('aria-current', 'true');
            await expect(page.locator('#idx-hero-newer')).toBeDisabled();
        });
    }

    test('ヒーローの絵が届くまで、背景・ロゴ・ボタンを隠して読み込み中の印を出す', async ({ page }) => {
        await mockStoryJson(page, FIXTURE_STORY);
        // 絵は、検査が「届けてよい」と合図するまで返さない。以前は 1.5 秒遅らせていたが、CI の遅い runner（macOS）では
        // ページを開くまでに 1.5 秒以上かかり、読み込み中の印を見る前に絵が届いていた（2026-12-03 の 8 回目の CI）
        let deliver = (): void => undefined;
        const gate = new Promise<void>((resolve) => { deliver = resolve; });
        await mockThemeFiles(page, { match: '/vol01/theme/hero-wide', until: gate });
        try {
            // 既定の goto は load（画像の到着）まで待つ＝合図まで進まない。DOM ができた時点で止める
            await page.goto('/lirmena/', { waitUntil: 'domcontentloaded' });
            const loading = () => page.evaluate(() => document.documentElement.hasAttribute('data-hero-loading'));
            expect(await loading()).toBe(true);
            await expect(page.locator('#idx-hero-loading')).toBeVisible();
            await expect(page.locator('#idx-page-bg')).toHaveCSS('opacity', '0');
            // 届いたら外れる
            deliver();
            await expect.poll(loading).toBe(false);
            await expect(page.locator('#idx-hero-loading')).toBeHidden();
        } finally {
            // 途中で落ちても、ページを閉じる前に返しておく
            deliver();
        }
    });
});

// ── スマホを横向きにしたときのロゴと読み始めるボタン ────────────────────────────
// 【未対応。fixme＝今は走らせない。直すときに fixme を外す。plans/2026-11-26-toc-hero-landscape.md】
// 作者の指示（2026-11-26）：「スマホ横にしたときのタイトルの位置が想定と違う」「PCのときと同じような位置になるようにしたい」。
// PC（1280×800）の位置：ロゴの中心が画面幅の 75%・ヒーローの高さの 41%、ボタンはロゴのすぐ下で最初の 1 画面に入る。
// いま（2026-11-26 の実測）：
//   幅 900 以下の横向き（898×357・844×390）＝縦持ち用の組み方になり、ロゴが右端（91%）、ボタンは中央で画面の下へ外れる（y499）
//   幅 901 以上の横向き（915×412・932×430）＝PC の組み方だが、ヒーローの最低の高さ 560 が画面より高く、ボタンが画面の下へ外れる（y408）
// 「PC と同じような位置」の読み方（ロゴは右寄りの中ほど・ボタンはロゴの下・どちらも最初の 1 画面に入る）は Claude の解釈。
// 数値の幅は、直す前に作者と決める。素材は実物を使う（1x1 に差し替えるとロゴの大きさが変わる）。
test.describe('目次のヒーロー：スマホを横向きにしたときの位置', () => {
    const LANDSCAPE: [number, number][] = [[898, 357], [844, 390], [915, 412], [932, 430]];
    for (const [w, h] of LANDSCAPE) {
        test.fixme(`横向き ${w}×${h}：ロゴとボタンが PC と同じような位置で、最初の 1 画面に入る`, async ({ browser }) => {
            const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
            const page = await ctx.newPage();
            await page.goto('/lirmena/');
            await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute('data-hero-loading'))).toBe(false);
            const m = await page.evaluate(() => {
                const r = (id: string) => {
                    const target = document.getElementById(id);
                    if (!target) throw new Error(id + ' が無い');
                    return target.getBoundingClientRect();
                };
                const logo = r('idx-hero-logo'), cta = r('idx-cta-btn');
                return {
                    vw: innerWidth, vh: innerHeight,
                    logoTop: logo.top, logoBottom: logo.bottom, logoCx: logo.left + logo.width / 2,
                    ctaTop: cta.top, ctaBottom: cta.bottom, ctaCx: cta.left + cta.width / 2,
                };
            });
            // ロゴもボタンも、スクロールしない最初の 1 画面に全部入る
            expect(m.logoTop).toBeGreaterThanOrEqual(0);
            expect(m.logoBottom).toBeLessThanOrEqual(m.vh);
            expect(m.ctaTop).toBeGreaterThanOrEqual(0);
            expect(m.ctaBottom).toBeLessThanOrEqual(m.vh);
            // ロゴは右寄りの中ほど（PC は 69〜75%）。右端に張り付かない
            expect(m.logoCx / m.vw).toBeGreaterThan(0.62);
            expect(m.logoCx / m.vw).toBeLessThan(0.82);
            // ボタンはロゴの下（横の中心がロゴと近い。PC は差が 60px 以内）で、ロゴより下にある
            expect(Math.abs(m.ctaCx - m.logoCx)).toBeLessThan(80);
            expect(m.ctaTop).toBeGreaterThanOrEqual(m.logoBottom);
            await ctx.close();
        });
    }
});

// ── 次巻の公開直後（要件 06-7「次巻の公開直後」。受け入れ条件 E）──────────────────
// 本番の story.json では表が空なので、ビルド済みの目次の HTML の表だけを route で差し替える（埋め込みの結線は E7・Vitest で見る）。
test.describe('次巻の公開直後：story.json を待たずに正しい巻を出す', () => {
    // 読破キー → 到達する stage の表（FIXTURE_STORY なら 01-02 → 2 / 03-01 → 3）
    const TABLE = '{"01-02":2,"03-01":3}';

    async function withTable(page: Page, table: string): Promise<void> {
        await page.route(/\/lirmena\/(\?.*)?$/, async (route: Route) => {
            const res = await route.fetch();
            const html = await res.text();
            const body = html.replace(/var table = \{[^}]*\};/, `var table = ${table};`);
            expect(body).toContain(`var table = ${table};`);
            await route.fulfill({ response: res, body });
        });
    }

    // story.json を届けない（読者の回線が遅い状態の極端な形）
    async function holdStory(page: Page): Promise<void> {
        await page.route('**/story.json', () => { /* 応答しない */ });
    }

    async function seedStorage(page: Page, read: string[], cached: string | null): Promise<void> {
        await page.addInitScript(({ read, cached }) => {
            try {
                localStorage.setItem('read', JSON.stringify(read));
                localStorage.setItem('schemaVersion', '5');
                if (cached !== null) localStorage.setItem('lirmena.storyStage', cached);
            } catch { /* noop */ }
        }, { read, cached });
    }

    const heroSrc = (page: Page, id: string) => page.locator(id).evaluate((el) => (el as HTMLImageElement).getAttribute('src') ?? '');

    test('E1 読破済み・キャッシュ 1・story.json が届かない：第 2 巻の絵・ロゴ・背景が出て、第 1 巻の素材を取得しない', async ({ page }) => {
        const vol1: string[] = [];
        page.on('request', (r) => { if (r.url().includes('vol01/theme/')) vol1.push(r.url()); });
        await mockThemeFiles(page);
        await holdStory(page);
        await withTable(page, TABLE);
        await seedStorage(page, ['01-02'], '1');
        await page.goto('/lirmena/');
        await expect(page.locator('html')).toHaveAttribute('data-story-stage', '2');
        expect(await heroSrc(page, '#idx-hero-img')).toMatch(/vol02\/theme\//);
        expect(await heroSrc(page, '#idx-hero-logo')).toMatch(/vol02\/theme\//);
        expect(await heroSrc(page, '#idx-page-bg')).toMatch(/vol02\/theme\//);
        await expect(page.locator('#idx-hero-img')).toBeVisible();
        expect(await page.evaluate(() => localStorage.getItem('lirmena.storyStage'))).toBe('2');
        expect(vol1).toEqual([]);
    });

    test('E2 キャッシュのほうが高いときは下げない（下げるのは story.json の計算だけ）', async ({ page }) => {
        await mockThemeFiles(page);
        await holdStory(page);
        await withTable(page, TABLE);
        await seedStorage(page, ['01-02'], '3');
        await page.goto('/lirmena/');
        await expect(page.locator('html')).toHaveAttribute('data-story-stage', '3');
        expect(await page.evaluate(() => localStorage.getItem('lirmena.storyStage'))).toBe('3');
    });

    test('E3 読破なしは第 1 巻のまま', async ({ page }) => {
        await mockThemeFiles(page);
        await holdStory(page);
        await withTable(page, TABLE);
        await page.goto('/lirmena/');
        await expect(page.locator('html')).toHaveAttribute('data-story-stage', '1');
        expect(await heroSrc(page, '#idx-hero-img')).toMatch(/vol01\/theme\//);
    });

    test('E4 localStorage が使えない環境でも目次が壊れない', async ({ page }) => {
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.addInitScript(() => {
            Object.defineProperty(window, 'localStorage', {
                configurable: true,
                enumerable: true,
                get() { throw new DOMException('The operation is insecure.', 'SecurityError'); },
            });
        });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await withTable(page, TABLE);
        await page.goto('/lirmena/');
        await expect(page.locator('#episodes-area .idx-chip').first()).toBeVisible();
        expect(errors).toEqual([]);
    });

    test('E5 目次の story.json は毎回確認して取得する（cache: no-cache）', async ({ page }) => {
        await page.addInitScript(() => {
            const original = window.fetch.bind(window);
            window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
                const url = input instanceof Request ? input.url : String(input);
                if (url.endsWith('story.json')) (window as unknown as { __storyInit?: RequestInit }).__storyInit = init;
                return original(input, init);
            };
        });
        await mockStoryJson(page, FIXTURE_STORY);
        await mockThemeFiles(page);
        await page.goto('/lirmena/');
        await expect(page.locator('#episodes-area .idx-chip').first()).toBeVisible();
        expect(await page.evaluate(() => (window as unknown as { __storyInit?: RequestInit }).__storyInit?.cache)).toBe('no-cache');
    });

    test('E7 ビルドされた目次の HTML に埋め込みの印が残っていない（表は空でも結線を通っている）', async ({ page }) => {
        const res = await page.request.get('/lirmena/');
        const html = await res.text();
        expect(html).not.toContain('stage-table');
        // 配信された表は、公開中の story.json から計算した表と同じ（本番は第 2 巻の公開まで空。公開後は中身まで見る）
        const embedded = /var table = (\{[^}]*\});/.exec(html);
        const embeddedTable = required(embedded, 'ビルドされた目次の HTML に埋め込まれた表');
        const story: unknown = JSON.parse(readFileSync(resolve(process.cwd(), 'public/story.json'), 'utf-8'));
        if (!isStoryData(story)) throw new Error('public/story.json の形が崩れている');
        expect(JSON.parse(required(embeddedTable[1], '埋め込まれた表の本体'))).toEqual(buildStageTable(story));
    });
});
