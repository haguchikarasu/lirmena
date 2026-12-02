/*
 * 短い画面の巡回 E2E：スマホ横向き・狭い高さで、操作部品がはみ出して届かない崩れを、画面ごとに機械で拾う
 * （plan 2026-12-02 の 2-10）。
 *
 * ねらい：横向き・低い画面の崩れは、これまで人の目や偶然で 1 件ずつ見つかり、検査はその 1 件の後追いしかしていなかった。
 *   tool/visual-baseline の画面一覧（目次・タイトル・本文の縦横・各シート・資料ページ）を短い画面で開いて、同じ物差しで見る。
 *
 * 大きさ：844×390（横向きの代表）・667×375（小さい横向き）・320×568（いちばん狭い縦持ち）。どれも指の端末として開く
 *   （hasTouch。Chromium・WebKit は isMobile も。Firefox は isMobile を受けない＝target-size.spec.ts と同じ）。
 *   data-device は (pointer: coarse) で決まる（src/device.ts）。
 *
 * 検査は **画面×大きさごとに 1 件**（1 件で画面を順に回すと、先の既知の崩れで止まって後ろの画面を見ないため）。
 *
 * 見るもの（画面ごとに）：
 *   A. 見えている操作部品（リンク・ボタン・入力・summary・tabindex の付いた物）の矩形が、届く範囲にあるか。
 *      「届く」＝部品を囲むスクロールの箱（overflow: auto/scroll）と文書のスクロールで、部品の矩形を見える所へ運べる。
 *      overflow: hidden/clip の箱と、position: fixed の部品の画面は、スクロールで運べない＝見えている範囲に入っていないと外れ。
 *      開いている modal の <dialog> があれば、その中の部品だけを見る（裏は inert で押せない）。
 *   B. 1 画面に固定する作りのページで、文書が画面からはみ出していないか（scrollWidth ≤ 幅・scrollHeight ≤ 高さ）。
 *      どのページを「固定」と見るかは下の FIXED の注記（design/architecture.md「ビューポート高さの単位」の (1)・(7)）。
 *      目次は文書ごとスクロールする作りなので、横のはみ出しだけを見る。
 *   C. 見えているスクロールの箱が、中身をはみ出させたまま潰れていないか（見える高さ・幅が 24px 未満）。
 *      A は「部品が届くか」しか見ないので、操作部品を含まない読み物の箱（変更履歴の一覧など）が潰れても拾えない。その補い。
 *   比べる画面の大きさは、指定した viewport の数値を使う（isMobile の文脈では、はみ出しに合わせて innerWidth が広がることがある）。
 *
 * 見ないもの：見た目の位置の良し悪し（目次のロゴの位置は toc-hero.spec.ts）、部品が他の要素の裏に隠れていないか
 *   （矩形だけを見る）、押せる大きさ（target-size.spec.ts）、iOS Safari の実機・アドレスバーの出入り（自動テストでは vh＝svh）。
 *   固定の文脈（Firefox の isMobile 無し）での data-device の違いは追わない＝そのブラウザで開いたままの組み方を見る。
 *
 * 既知の失敗の印：KNOWN の表に載っている「画面×大きさ」の検査だけ、3 ブラウザとも「落ちるはず」（test.fail）にする。
 *   通ると赤になる＝直したら表から行を消す。_browser-gaps.ts の表はブラウザ単位で、3 ブラウザとも落ちる物には向かないので、
 *   このファイルの中に持つ。表に無い検査が落ちたら、印を付けずに原因を調べる（サイトの崩れか、検査の作りの問題か）。
 *
 * 依存: ./_fixtures（test / expect。初回の案内を黙らせる・コンソールのエラーの見張り）、./_records（waitReader）、
 *       ./_webkit-avif（WebKit で AVIF を PNG に差し替える）
 */

import { test, expect } from './_fixtures';
import type { Page } from '@playwright/test';
import { waitReader } from './_records';
import { routeAvifAsPngOnWebKit } from './_webkit-avif';

type Size = { name: string; width: number; height: number };
const SIZES: Size[] = [
    { name: '横 844×390', width: 844, height: 390 },
    { name: '横 667×375', width: 667, height: 375 },
    { name: '縦 320×568', width: 320, height: 568 },
];

// 文書のはみ出しの見方。fixed＝縦横とも 1 画面に収まる作り、x＝横だけ（縦は文書がスクロールする作り）
type Fit = 'fixed' | 'x';

type Scene = {
    name: string;
    url: string;
    fit: Fit;
    // 先付ける localStorage（null は外す。_fixtures の黙らせを外すときに使う）
    ls?: Record<string, string | null>;
    prep: (page: Page) => Promise<void>;
    // 届かなくてよい操作部品（届かない部品の一覧の文に当てる）。仕様で隠れてよい物だけ、理由を添えて書く
    mayHide?: RegExp;
};

// 既知の失敗：「画面名 / 大きさの名前」→ 理由（plan のファイル名）。直したら行を消す
const KNOWN: Record<string, string> = {
    // 変更履歴の一覧が高さ 0 に潰れる（C で落ちる）
    'タイトル / 横 844×390': 'plans/2026-10-06-title-changelog-short-viewport.md（横向きで変更履歴の一覧が潰れる）',
    'タイトル / 横 667×375': 'plans/2026-10-06-title-changelog-short-viewport.md（横向きで変更履歴の一覧が潰れる）',
    // 文書の高さが画面を超える（B で落ちる）。667×375 では超えない
    '人物ページ / 横 844×390': 'plans/2026-11-27-characters-page-landscape-overflow.md（横向きでページが縦にはみ出す）',
    // 本文末の「次へ」と共有のボタンが固定の 328px で、幅 320 から左右に 4px 出る（A・B で落ちる）。作者：「次へ」を変えるときに直す
    '本文（横書き） / 縦 320×568': 'plans/2026-12-03-reader-end-buttons-narrow.md（本文末のボタンが幅 320 からはみ出す）',
    '本文（横書き）・メニュー / 縦 320×568': 'plans/2026-12-03-reader-end-buttons-narrow.md（本文末のボタンが幅 320 からはみ出す）',
};

// ── 画面を開く手順（tool/visual-baseline/capture.mjs の scene の表に合わせる）──
const visible = (page: Page, sel: string): Promise<void> => expect(page.locator(sel)).toBeVisible();

async function openMenuItem(page: Page, name: string): Promise<void> {
    await page.locator('#menu-toggle').click();
    await page.getByRole('button', { name, exact: true }).click();
}

async function tocReady(page: Page): Promise<void> {
    await expect(page.locator('#episodes-area .idx-chip').first()).toBeAttached();
    await expect(page.locator('html')).not.toHaveAttribute('data-hero-loading');
}

const R = 'contents/01-01.html';
function readerScenes(tag: string, mode: 'horizontal' | 'vertical', full: boolean): Scene[] {
    const ls = { 'lirmena.writingMode': mode };
    const s: Scene[] = [
        { name: `本文${tag}`, url: R, fit: 'fixed', ls, prep: waitReader },
        { name: `本文${tag}・メニュー`, url: R, fit: 'fixed', ls, prep: async (p) => {
            await waitReader(p);
            await p.locator('#menu-toggle').click();
            await expect(p.getByRole('button', { name: '設定', exact: true })).toBeVisible();
        } },
        { name: `本文${tag}・設定`, url: R, fit: 'fixed', ls, prep: async (p) => { await waitReader(p); await openMenuItem(p, '設定'); await visible(p, '#settings-popup'); } },
        { name: `本文${tag}・チュートリアル`, url: R, fit: 'fixed', ls: { ...ls, 'lirmena.tutorialSeen': null },
            prep: async (p) => { await waitReader(p); await visible(p, '#tutorial-popup'); } },
    ];
    if (full) s.push(
        { name: `本文${tag}・栞`, url: R, fit: 'fixed', ls, prep: async (p) => { await waitReader(p); await openMenuItem(p, '栞を追加'); await visible(p, '#bookmark-popup'); } },
        { name: `本文${tag}・共有`, url: R, fit: 'fixed', ls, prep: async (p) => { await waitReader(p); await openMenuItem(p, '共有'); await visible(p, '#share-popup'); } },
        { name: `本文${tag}・人物シート`, url: R, fit: 'fixed', ls, prep: async (p) => { await waitReader(p); await openMenuItem(p, '人物'); await visible(p, '#characters-overlay'); } },
        // 「原寸で開く」は地図の枠の左下にあり、半分の高さで開いたシートでは、横向きの低い画面だと下端の外に出る。
        // 見えなくてよい物（作者 2026-12-03：「そもそも『原寸で開く』は見えなくていいもの」。シートを引き上げれば出る）
        { name: `本文${tag}・地図シート`, url: R, fit: 'fixed', ls, mayHide: /^a#map-popup-open「/,
            prep: async (p) => { await waitReader(p); await openMenuItem(p, '地図'); await visible(p, '#map-overlay'); } },
        { name: `本文${tag}・用語シート`, url: R, fit: 'fixed', ls, prep: async (p) => { await waitReader(p); await openMenuItem(p, '用語'); await visible(p, '#glossary-overlay'); } },
        { name: `本文${tag}・確認`, url: R, fit: 'fixed', ls, prep: async (p) => {
            await waitReader(p); await openMenuItem(p, '設定'); await visible(p, '#settings-popup');
            await p.getByRole('button', { name: '設定を初期値に戻す' }).click(); await visible(p, '#confirm-dialog');
        } },
        { name: `本文・初回の読み方`, url: R, fit: 'fixed', ls: { 'lirmena.writingMode': null, 'lirmena.presetAsked': null },
            prep: async (p) => { await waitReader(p); await visible(p, '#firstrun-popup'); } },
    );
    return s;
}

// fit の決め方：
//   - 本文（シート・メニューを開いた状態も）＝fixed。読書エリアは #main-container の中だけでスクロールし、文書は 1 画面
//     （architecture.md (1)(2)(6)）
//   - 資料ページ＝fixed。幅 900 以下は 3 枚とも 1 画面に固定する作り（world-page.css の冒頭・architecture.md (7)）。
//     ここで回す 3 つの大きさはどれも幅 900 以下
//   - 目次＝x。文書ごと縦にスクロールする作り（ヒーローの下に巻の一覧が続く）。横のはみ出しだけを見る
//   - タイトル＝fixed。1 画面の扉（_title.css の % の位置で組む。design/modules/title.md）
const SCENES: Scene[] = [
    { name: '目次', url: '', fit: 'x', prep: tocReady },
    { name: '目次・設定', url: '', fit: 'x', prep: async (p) => { await tocReady(p); await p.locator('#idx-btn-settings').click(); await visible(p, '#settings-popup'); } },
    { name: '目次・共有', url: '', fit: 'x', prep: async (p) => { await tocReady(p); await p.locator('#idx-btn-share').click(); await visible(p, '#share-popup'); } },
    { name: 'タイトル', url: 'contents/01-00.html', fit: 'fixed', prep: (p) => visible(p, '#title-screen') },
    ...readerScenes('（横書き）', 'horizontal', true),
    ...readerScenes('（縦書き）', 'vertical', false),
    { name: '人物ページ', url: 'characters.html', fit: 'fixed', prep: (p) => visible(p, '#wp-panel .cv-face >> nth=0') },
    { name: '地図ページ', url: 'map.html', fit: 'fixed', prep: (p) => visible(p, '#wp-panel > * >> nth=0') },
    { name: '用語集ページ', url: 'glossary.html', fit: 'fixed', prep: (p) => visible(p, '#gl-list > * >> nth=0') },
];

// 有限のアニメーション・トランジション（シートの開く動きなど）が終わるまで待つ。終わりの無いものは待たない
async function settle(page: Page): Promise<void> {
    await page.evaluate(async () => {
        const raf = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => { r(); }));
        await document.fonts.ready;
        const deadline = performance.now() + 5000;
        for (;;) {
            const running = document.getAnimations().filter((a) => {
                const t = a.effect?.getComputedTiming?.();
                return a.playState === 'running' && t && Number.isFinite(Number(t.endTime));
            });
            if (!running.length || performance.now() > deadline) break;
            await Promise.race([Promise.all(running.map((a) => a.finished.catch(() => undefined))), new Promise((r) => setTimeout(r, 300))]);
        }
        for (let i = 0; i < 3; i++) await raf();
    });
}

type Report = { unreachable: string[]; collapsed: string[]; docW: number; docH: number; device: string | null };

// ページの中で測る。W×H は指定した画面の大きさ
function measure({ W, H }: { W: number; H: number }): Report {
    const TOL = 1;
    const desc = (el: Element): string => {
        const id = el.id ? `#${el.id}` : '';
        const cls = !id && typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : '';
        const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 20);
        return `${el.tagName.toLowerCase()}${id}${cls}${label ? `「${label}」` : ''}`;
    };
    const fmt = (r: DOMRect): string => `[${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}×${Math.round(r.height)}]`;
    const vis = (el: Element): boolean => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const scrollKinds = new Set(['auto', 'scroll']);
    const isClip = (v: string): boolean => v !== 'visible';
    // 書字方向が右から左の箱は scrollLeft が 0 から負へ動く
    const rtlX = (el: Element): boolean => {
        const cs = getComputedStyle(el);
        return cs.direction === 'rtl' || cs.writingMode === 'vertical-rl' || cs.writingMode === 'sideways-rl';
    };
    // 箱がスクロールで動かせる残り（左・右・上・下）
    const avail = (el: Element): [number, number, number, number] => {
        const maxX = el.scrollWidth - el.clientWidth, maxY = el.scrollHeight - el.clientHeight;
        const sl = el.scrollLeft, st = el.scrollTop;
        const [l, r] = sl <= 0 && rtlX(el) ? [maxX + sl, -sl] : [sl, maxX - sl];
        return [Math.max(0, l), Math.max(0, r), Math.max(0, st), Math.max(0, maxY - st)];
    };
    // position: fixed の子孫を切り取る（包含ブロックになる）祖先か
    const makesFixedCB = (cs: CSSStyleDeclaration): boolean =>
        cs.transform !== 'none' || cs.filter !== 'none' || cs.perspective !== 'none' || /paint|layout|strict|content/.test(cs.contain);

    // modal が重なっているとき（設定の上の確認など）は、文書の順で最後のもの＝後から開いた上の物と見る
    const modal = Array.from(document.querySelectorAll('dialog:modal')).pop() ?? null;
    const scope: ParentNode = modal ?? document;
    const SEL = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])';
    const unreachable: string[] = [];
    for (const el of Array.from(scope.querySelectorAll(SEL))) {
        if (el.closest('[inert], [aria-hidden="true"]')) continue;
        if ((el as HTMLButtonElement).disabled) continue;
        if (!vis(el)) continue;
        const r0 = el.getBoundingClientRect();
        if (r0.width < 2 || r0.height < 2) continue;   // 見えない置き方（1px の sr-only など）
        // 外側の箱と比べる範囲。内側のスクロールの箱を通ったら、その軸はその箱の見える範囲に置き換える
        // （箱の中でスクロールすれば部品はその範囲へ来る。外側の箱は、その範囲を見せられるかで見る）
        const r = { left: r0.left, right: r0.right, top: r0.top, bottom: r0.bottom };
        let fixed = getComputedStyle(el).position === 'fixed';
        let ok = true;
        let why = '';
        for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
            const cs = getComputedStyle(p);
            if (fixed) {
                if (!makesFixedCB(cs)) { if (cs.position === 'fixed') fixed = true; continue; }
                fixed = false;
            }
            if (cs.position === 'fixed') fixed = true;
            const ox = cs.overflowX, oy = cs.overflowY;
            if (!isClip(ox) && !isClip(oy)) continue;
            const b = p.getBoundingClientRect();
            const cl = b.left + p.clientLeft, ct = b.top + p.clientTop;
            const [al, ar, at, ab] = avail(p);
            const sx = scrollKinds.has(ox), sy = scrollKinds.has(oy);
            if (isClip(ox) && (r.left < cl - (sx ? al : 0) - TOL || r.right > cl + p.clientWidth + (sx ? ar : 0) + TOL)) {
                ok = false; why = `横が ${desc(p)} ${fmt(b)} の外`; break;
            }
            if (isClip(oy) && (r.top < ct - (sy ? at : 0) - TOL || r.bottom > ct + p.clientHeight + (sy ? ab : 0) + TOL)) {
                ok = false; why = `縦が ${desc(p)} ${fmt(b)} の外`; break;
            }
            if (sx && (al > 0 || ar > 0)) { r.left = Math.max(r.left, cl); r.right = Math.min(r.right, cl + p.clientWidth); if (r.right < r.left) { r.left = cl; r.right = cl + Math.min(p.clientWidth, r0.width); } }
            if (sy && (at > 0 || ab > 0)) { r.top = Math.max(r.top, ct); r.bottom = Math.min(r.bottom, ct + p.clientHeight); if (r.bottom < r.top) { r.top = ct; r.bottom = ct + Math.min(p.clientHeight, r0.height); } }
        }
        if (ok) {
            // 画面（文書のスクロールで運べる分を足す。fixed の部品は運べない）
            const [al, ar, at, ab] = fixed ? [0, 0, 0, 0] : avail(document.scrollingElement ?? document.documentElement);
            if (r.left < -al - TOL || r.right > W + ar + TOL || r.top < -at - TOL || r.bottom > H + ab + TOL) {
                ok = false; why = `画面の外${fixed ? '（fixed）' : ''}`;
            }
        }
        if (!ok) unreachable.push(`${desc(el)} ${fmt(r0)}：${why}`);
    }

    // C. 見えているスクロールの箱が、中身をはみ出させたまま潰れていない
    const collapsed: string[] = [];
    const MIN = 24;
    for (const el of Array.from(scope.querySelectorAll('*'))) {
        if (el.closest('[inert], [aria-hidden="true"]')) continue;
        const cs = getComputedStyle(el);
        const sx = scrollKinds.has(cs.overflowX), sy = scrollKinds.has(cs.overflowY);
        if (!sx && !sy) continue;
        if (!vis(el)) continue;
        const overY = sy && el.scrollHeight - el.clientHeight > TOL;
        const overX = sx && el.scrollWidth - el.clientWidth > TOL;
        if ((overY && el.clientHeight < MIN) || (overX && el.clientWidth < MIN)) {
            collapsed.push(`${desc(el)} ${fmt(el.getBoundingClientRect())}：見える ${el.clientWidth}×${el.clientHeight}・中身 ${el.scrollWidth}×${el.scrollHeight}`);
        }
    }

    const de = document.documentElement;
    return { unreachable, collapsed, docW: de.scrollWidth, docH: de.scrollHeight, device: de.getAttribute('data-device') };
}

for (const size of SIZES) {
    test.describe(`短い画面 ${size.name}`, () => {
        test.use({
            viewport: { width: size.width, height: size.height },
            hasTouch: true,
            // Firefox は isMobile を受けない（target-size.spec.ts と同じ）
            isMobile: async ({ browserName }, use) => { await use(browserName !== 'firefox'); },
        });

        for (const scene of SCENES) {
            test(`${scene.name}：操作部品が届き、はみ出さない`, async ({ page, browserName }) => {
                const known = KNOWN[`${scene.name} / ${size.name}`];
                test.fail(known !== undefined, known);
                if (scene.ls) {
                    await page.addInitScript((ls) => {
                        try {
                            for (const [k, v] of Object.entries(ls)) {
                                if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
                            }
                        } catch { /* noop */ }
                    }, scene.ls);
                }
                // WebKit（Windows 版）は AVIF を読めないので、絵の中身を PNG に差し替える（_webkit-avif.ts）。
                // 差し替えないと目次のヒーローの絵が届かず、読み込み中の印が 8 秒外れない。ロゴは webp なので大きさは変わらない
                await routeAvifAsPngOnWebKit(page, browserName);
                await page.goto(`/lirmena/${scene.url}`);
                await scene.prep(page);
                await settle(page);
                const m = await page.evaluate(measure, { W: size.width, H: size.height });
                const mayHide = scene.mayHide;
                                const unreachable = mayHide ? m.unreachable.filter((u: string) => !mayHide.test(u)) : m.unreachable;
                expect.soft(unreachable, `届かない操作部品（data-device=${m.device}）`).toEqual([]);
                expect.soft(m.collapsed, '潰れたスクロールの箱').toEqual([]);
                expect.soft(m.docW, '文書の横のはみ出し（scrollWidth）').toBeLessThanOrEqual(size.width);
                if (scene.fit === 'fixed') expect.soft(m.docH, '1 画面に固定する作りの縦のはみ出し（scrollHeight）').toBeLessThanOrEqual(size.height);
            });
        }
    });
}
