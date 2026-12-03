/*
 * アクセシビリティの汎用の巡回 E2E（plan 2026-12-02 の 2-11。監査 e2e-8 を受けたもの）。
 *
 * ねらい：アクセシビリティの機械検査が「過去に直した箇所の列挙」（target-size.spec.ts・color-contrast.spec.ts）だけだと、
 *   新しく足した部品に効かない。主要な画面の、見えている部品を全部拾って同じ基準で見る。名指しの 2 本は回帰の検査として残す。
 *
 * 見る画面：目次・本文（横書き・縦書き）・タイトル（01-00）・用語集。それぞれ PC（1280×800）とスマホ（390×844 touch）。
 *   検査は画面×幅ごとに 1 件（先の画面で落ちても、後ろの画面が見られるように）。開いた直後の状態だけを見る（シートは開かない）。
 *   本文だけは 2 つの状態を見る：開いた直後の開幕（黒い余白に「もどる」「読み進める」。文字と押せる部品は画面に見えている物だけ）と、「読み進める」の後。
 *
 * 見るもの：
 *   1. 押せる範囲（WCAG 2.5.8）：見えている操作部品（a[href]・button・input・select・textarea・summary・role が button などの物）が、
 *      押せる範囲 24×24 以上か。押せる範囲は target-size.spec.ts と同じく `document.elementFromPoint` で点を探って測る
 *      （疑似要素で広げた分も数える。中心を通る縦・横の線の上で、部品自身か中の要素に当たる長さ）。label に入った input は label を測る。
 *      足りない物は「間隔の例外」を見る：中心に置いた直径 24px の円が、ほかの部品の押せる範囲に入らず、ほかの小さい部品の円とも重ならなければ合格。
 *      文の中のリンク（display: inline で、前後に文がある a）は「文の中」の例外として数だけ出す。
 *   2. 文字のコントラスト（WCAG 1.4.3）：見えている文字（テキストノードを持つ要素。操作部品の文字も本文・見出しも）が 4.5:1 以上か。
 *      大きい文字（24px 以上、または 太字で 18.66px 以上＝18pt・14pt）は 3:1。式は color-contrast.spec.ts と同じ
 *      （祖先の背景色を不透明に当たるまで重ねた単色を地とし、文字色は不透明度のぶんだけ地に混ぜる）。祖先の opacity も掛ける。
 *      色は 1px の canvas に塗って sRGB で読む（計算後の色が oklab() で返ることがあるため）。
 *      地が絵の文字（祖先に背景画像、または 不透明な地より上に、文字に重なる img・背景画像の要素がある。画面に固定した絵＝目次の
 *      `#idx-page-bg`・本文の `#bg-stack` は、スクロールすればどの文字の下にも来るので位置を見ずに重なる扱い）は、絵の代わりに
 *      黒〜白の灰色を敷いて最悪の比を取る。それでも足りれば合格（絵が何色でも読める）として数える。
 *   違反は soft で集め、画面ごとに「押せる範囲」「コントラスト」の 2 つの一覧で落とす。数は annotation に出す。
 *
 * 見ないもの：
 *   - 地が絵で、最悪の灰色では足りない文字。絵の色しだいで単色に決まらないので対象外にして、件数と要素を annotation
 *     （「対象外（地が絵で単色に決まらない）」）に出す。絵の上の文字は手で測る。
 *   - 押せない部品（disabled）とその文字、画面の外へ追い出した文字（スクリーンリーダー用の 1px の文字など）、入力欄の案内文（名指しの検査が見る）。
 *   - 中心が別の要素に覆われていて押せない部品は、押せる範囲を測らず件数だけ出す（「覆われている」）。
 *   - 文字でない部品のコントラスト（1.4.11）、フォーカスの見た目。
 *
 * chromium だけで回す：押せる範囲とコントラストはエンジンの差が小さい。ブラウザごとの差（Firefox の端の丸めなど）は、
 *   3 ブラウザで回る名指しの検査（target-size.spec.ts・color-contrast.spec.ts）が見る。
 *
 * 依存: ./_fixtures（test / expect。初回ポップアップを黙らせ、コンソールのエラーで落とす）。開き方は toc-page.spec.ts・
 *   navigation.spec.ts・glossary.spec.ts・writing-mode.spec.ts・changelog-filter.spec.ts に倣う。縦書きは line-length.spec.ts と同じく
 *   localStorage の `lirmena.writingMode` を先付ける。
 */

import type { Page } from '@playwright/test';
import { test, expect } from './_fixtures';
import { required } from '../src/core/required';

/**
 * 既知の違反：直すと決めて残務（plan）に積んだもの。当たる違反は一覧から外す代わりに、**その画面で必ず 1 件以上当たる**ことを見る
 * （直ったのに表に残っていると落ちる＝直したら行を消す）。画面×幅の 1 件ごと test.fail にしないのは、同じ画面のほかの違反を隠さないため。
 */
type Known = { screens: string[]; kind: '押せる範囲' | 'コントラスト'; match: RegExp; plan: string };
const KNOWN: Known[] = [
    { screens: ['タイトル'], kind: '押せる範囲', match: /^a「v\d+\.\d+\.\d+」/, plan: 'plans/2026-12-03-title-changelog-version-target.md' },
    { screens: ['本文（横書き）', '本文（縦書き）'], kind: 'コントラスト', match: /opening-caption/, plan: 'plans/2026-12-03-opening-back-caption-contrast.md' },
];

/** 違反の一覧から既知の物を外し、既知の物が 1 件も当たらなかった（＝直ったのに表に残っている）ものを返す */
function splitKnown(screen: string, kind: Known['kind'], found: string[]): { rest: string[]; stale: string[] } {
    const known = KNOWN.filter((k) => k.kind === kind && k.screens.includes(screen));
    const rest = found.filter((f) => !known.some((k) => k.match.test(f)));
    const stale = known.filter((k) => !found.some((f) => k.match.test(f))).map((k) => `${k.match}（${k.plan}）`);
    return { rest, stale };
}

test.skip(({ browserName }) => browserName !== 'chromium', '押せる範囲とコントラストはエンジンの差が小さいので chromium だけで回す（ブラウザの差は名指しの検査が見る）');

type Env = { name: string; use: { viewport: { width: number; height: number }; hasTouch?: boolean; isMobile?: boolean } };
const ENVS: Env[] = [
    { name: 'PC 1280×800', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'スマホ 390×844', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
];

type Phase = { name: string; go: (page: Page) => Promise<void>; viewportOnly?: boolean };
/** 画面。phases は開いたあとに順に踏む状態（本文は開幕と、読み進めた後の 2 つ）。無ければ開いた状態だけを見る */
type Screen = { name: string; open: (page: Page) => Promise<void>; phases?: Phase[] };

// 本文の 2 つの状態：開いた直後の開幕（本文の前の黒い余白に「もどる」「読み進める」）と、「読み進める」で本文に入った後
const READER_PHASES: Phase[] = [
    // 開幕の黒い余白は本文の地と違う（読み進めると背景の絵が出る）ので、開幕では画面に見えている文字だけを見る。
    // 押せる部品も、開幕で画面に見えている物だけを測る（画面の外の部品＝本文の末尾のボタンなどは、スクロールすると開幕を抜けるので
    // 開幕の状態では押せない。測るために寄せると、開幕にだけ出る「もどる」と重なる。CI の Linux で、本文の長さが変わって実際に起きた）
    { name: '開幕', viewportOnly: true, go: async (page) => { await expect(page.locator('html')).toHaveClass(/\bat-opening\b/); } },
    {
        name: '読み進めた後',
        go: async (page) => {
            await page.locator('#opening-affordance').getByRole('button', { name: '読み進める', exact: true }).click();
            await expect(page.locator('html')).not.toHaveClass(/\bat-opening\b/);
        },
    },
];

/** 本文ページを開き、本文が描かれて読み込み中の表示が消えるまで待つ（開幕の状態で止まる） */
async function openReader(page: Page, mode: 'horizontal' | 'vertical'): Promise<void> {
    await page.addInitScript((wm) => {
        try { localStorage.setItem('lirmena.writingMode', wm); } catch { /* noop */ }
    }, mode);
    await page.goto('/lirmena/contents/01-01.html');
    await expect(page.locator('#main-container')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-writing-mode', mode);
    await expect(page.locator('#loading')).toBeHidden();
    await expect(page.locator('#scene-content p').first()).toBeAttached();
}

const SCREENS: Screen[] = [
    {
        name: '目次',
        open: async (page) => {
            await page.goto('/lirmena/');
            await expect(page.locator('#episodes-area .idx-chip').first()).toBeVisible();
            await expect(page.locator('#content-changelog-list a').first()).toBeAttached();
        },
    },
    { name: '本文（横書き）', open: (page) => openReader(page, 'horizontal'), phases: READER_PHASES },
    { name: '本文（縦書き）', open: (page) => openReader(page, 'vertical'), phases: READER_PHASES },
    {
        name: 'タイトル',
        open: async (page) => {
            await page.goto('/lirmena/contents/01-00.html');
            await expect(page.locator('#btn-title-index')).toBeVisible();
        },
    },
    {
        name: '用語集',
        open: async (page) => {
            await page.goto('/lirmena/glossary.html');
            await expect(page.locator('#gl-list .gl-langs').first()).toBeVisible();
        },
    },
];

/** 開く動き・フェードが終わるのを待つ（終わりの無い動きは待たない） */
async function settle(page: Page): Promise<void> {
    await page.evaluate(() => Promise.all(document.getAnimations()
        .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity))
        .map((a) => a.finished.catch(() => undefined))));
    await page.waitForTimeout(300);
}

type TargetResult = {
    measured: number;
    inline: string[];          // 文の中のリンク（例外）
    covered: string[];         // 中心が覆われていて押せない
    small: string[];           // 24×24 未満で、間隔の例外にも当たらない
    spaced: string[];          // 24×24 未満だが、間隔の例外に当たる
};

/**
 * 押せる範囲（WCAG 2.5.8）を画面の中で測る。
 * viewportOnly＝開いた時点で画面に見えている部品だけを測る（collectTexts と同じ。開幕で使う）
 */
async function sweepTargets(page: Page, viewportOnly: boolean): Promise<TargetResult> {
    return page.evaluate((onlyInView) => {
        const SEL = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, '
            + '[role="button"], [role="link"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"]';
        const MIN = 24;
        const desc = (el: Element): string => {
            const id = el.id ? `#${el.id}` : '';
            const cls = (el.getAttribute('class') ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((c) => `.${c}`).join('');
            const txt = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 12);
            const label = el.getAttribute('aria-label') ?? '';
            return `${el.tagName.toLowerCase()}${id}${cls}${txt ? `「${txt}」` : label ? `[${label}]` : ''}`;
        };
        const shown = (el: Element): boolean => {
            if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
            if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        };
        const disabled = (el: Element): boolean => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';

        // 対象を集める。label に入った（か label[for] で結ばれた）input は、見えている label を測る
        const targets: Element[] = [];
        for (const el of document.querySelectorAll(SEL)) {
            if (disabled(el)) continue;
            let t: Element = el;
            const labels = (el as HTMLInputElement).labels;
            const label0 = labels?.[0];
            if (label0 && shown(label0)) t = label0;
            else if (!shown(el)) continue;
            if (onlyInView) {
                const r = t.getBoundingClientRect();
                if (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue;
            }
            if (!targets.includes(t) && !targets.some((o) => o !== t && o.contains(t) && o.matches(SEL))) targets.push(t);
        }
        // 当たった要素が属する対象（無ければ null）
        const ownerOf = (hit: Element | null): Element | null => {
            for (let n: Element | null = hit; n; n = n.parentElement) if (targets.includes(n)) return n;
            return null;
        };
        const center = (el: Element): [number, number] => {
            el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
            const r = el.getBoundingClientRect();
            return [r.left + r.width / 2, r.top + r.height / 2];
        };

        // 測るために部品を画面の中央へ寄せる（scrollIntoView）ので、終わったら元のスクロール位置へ戻す（後の状態を変えない）
        const scrolled: [Element, number, number][] = [];
        for (const el of [document.documentElement, ...document.querySelectorAll('body *')]) {
            if (el.scrollTop || el.scrollLeft) scrolled.push([el, el.scrollTop, el.scrollLeft]);
        }

        const res = { measured: 0, inline: [] as string[], covered: [] as string[], small: [] as string[], spaced: [] as string[] };
        const under: { el: Element; w: number; h: number }[] = [];
        for (const el of targets) {
            // 文の中のリンク：inline の a で、親のかたまりに自分以外の文がある
            if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') {
                let block: Element | null = el.parentElement;
                while (block && getComputedStyle(block).display.startsWith('inline')) block = block.parentElement;
                const rest = (block?.textContent ?? '').replace(el.textContent ?? '', '').trim();
                if (rest.length > 0) { res.inline.push(desc(el)); continue; }
            }
            const [cx, cy] = center(el);
            const own = (x: number, y: number): boolean => ownerOf(document.elementFromPoint(x, y)) === el;
            if (!own(cx, cy)) {
                const hit = document.elementFromPoint(cx, cy);
                res.covered.push(`${desc(el)} ← ${hit ? desc(hit) : 'null'}`);
                continue;
            }
            res.measured++;
            // 中心を通る縦・横の線で、自分に当たる長さを 0.5px 刻みで測る（40px 先まで。それより長ければ十分）
            const st = 0.5, lim = 40;
            let y0 = cy, y1 = cy, x0 = cx, x1 = cx;
            while (own(cx, y0 - st) && cy - y0 < lim) y0 -= st;
            while (own(cx, y1 + st) && y1 - cy < lim) y1 += st;
            while (own(x0 - st, cy) && cx - x0 < lim) x0 -= st;
            while (own(x1 + st, cy) && x1 - cx < lim) x1 += st;
            const w = x1 - x0, h = y1 - y0;
            if (w < MIN || h < MIN) under.push({ el, w, h });
        }

        // 間隔の例外：中心に置いた直径 24px の円が、ほかの部品の押せる範囲に入らず、ほかの小さい部品の円とも重ならない
        for (const u of under) {
            const [cx, cy] = center(u.el);
            const size = `${u.w.toFixed(1)}×${u.h.toFixed(1)}`;
            let clash = '';
            for (let dx = -12; dx <= 12 && !clash; dx += 1) {
                for (let dy = -12; dy <= 12 && !clash; dy += 1) {
                    if (dx * dx + dy * dy > 144) continue;
                    const o = ownerOf(document.elementFromPoint(cx + dx, cy + dy));
                    if (o && o !== u.el) clash = `円が ${desc(o)} に入る`;
                }
            }
            for (const v of under) {
                if (clash || v === u) continue;
                const r = v.el.getBoundingClientRect();
                const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
                if (d < MIN) clash = `円が ${desc(v.el)} の円と重なる（中心の間 ${d.toFixed(1)}px）`;
            }
            (clash ? res.small : res.spaced).push(`${desc(u.el)} ${size}${clash ? `：${clash}` : ''}`);
        }
        for (const el of document.querySelectorAll('body *')) {
            if (el.scrollTop || el.scrollLeft) { el.scrollTop = 0; el.scrollLeft = 0; }
        }
        document.documentElement.scrollTop = 0;
        document.documentElement.scrollLeft = 0;
        for (const [el, top, left] of scrolled) { el.scrollTop = top; el.scrollLeft = left; }
        return res;
    }, viewportOnly);
}

/**
 * 文字 1 つぶんの材料。layers は文字の下の背景色の層（上から順。[r, g, b, a]）。
 * picture=false なら最後の層が不透明（その上に半透明を重ねた単色が地）。picture=true なら layers は絵より上の半透明の層だけ
 */
type TextProbe = { desc: string; fg: number[]; alpha: number; layers: number[][]; picture: boolean; size: number; weight: number };

/**
 * 見えている文字の要素ごとに、文字色・不透明度・地（絵なら null）を集める。
 * viewportOnly＝画面に見えている文字だけを見る（開幕のように、いまの地が読み進めた後の地と違う状態で使う）
 */
async function collectTexts(page: Page, viewportOnly: boolean): Promise<TextProbe[]> {
    return page.evaluate((onlyInView) => {
        // 色の文字列を sRGB の [r, g, b, a] にする。計算後の色は oklab() などで返ることがあるので、数字を拾わずに 1px の canvas に塗って読む
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('canvas の 2d コンテキストが無い');
        const parse = (s: string): [number, number, number, number] => {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = s;
            ctx.fillRect(0, 0, 1, 1);
            const [r = 0, g = 0, b = 0, a = 0] = ctx.getImageData(0, 0, 1, 1).data;
            return [r, g, b, a / 255];
        };
        const desc = (el: Element): string => {
            const id = el.id ? `#${el.id}` : '';
            const cls = (el.getAttribute('class') ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((c) => `.${c}`).join('');
            const up = el.parentElement && !el.id ? `${el.parentElement.id ? `#${el.parentElement.id}` : el.parentElement.tagName.toLowerCase()} > ` : '';
            const txt = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 12);
            return `${up}${el.tagName.toLowerCase()}${id}${cls}「${txt}」`;
        };
        const overlap = (a: DOMRect, b: DOMRect): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        // 絵になりうる要素（img などと、背景画像を持つ要素）
        const pictures: Element[] = [];
        for (const el of document.querySelectorAll('body *')) {
            const isMedia = /^(IMG|PICTURE|VIDEO|CANVAS)$/.test(el.tagName);
            if ((isMedia || getComputedStyle(el).backgroundImage !== 'none') && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) pictures.push(el);
        }
        const fixedPics = new Set(pictures.filter((p) => {
            for (let n: Element | null = p; n; n = n.parentElement) if (getComputedStyle(n).position === 'fixed') return true;
            return false;
        }));

        const seen = new Set<Element>();
        const out: { desc: string; fg: number[]; alpha: number; layers: number[][]; picture: boolean; size: number; weight: number }[] = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let t = walker.nextNode(); t; t = walker.nextNode()) {
            if (!(t.textContent ?? '').trim()) continue;
            const el = t.parentElement;
            if (!el || seen.has(el)) continue;
            seen.add(el);
            if (el.closest('script, style, noscript, template, option')) continue;
            if (el.closest(':disabled, [aria-disabled="true"]')) continue;
            if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
            const range = document.createRange();
            range.selectNodeContents(t);
            const r = range.getBoundingClientRect();
            if (r.width <= 1 || r.height <= 1) continue;
            // スクリーンリーダー用に 1px の箱へ閉じ込めた文字（.sr-only・.idx-sr-only）。文字の範囲は箱からはみ出して測れるので、
            // 自分か祖先の箱が 1px 以下なら見えていない扱い
            let clipped = false;
            for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
                const b = n.getBoundingClientRect();
                if (b.width <= 1 || b.height <= 1) { clipped = true; break; }
            }
            // 画面の外の文字は除かない（内側のスクロールの先・縦書きで左へ続く本文と、追い出した文字とを見分けられない）
            if (clipped) continue;
            if (onlyInView && (r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight)) continue;
            const cs = getComputedStyle(el);

            // 地：上（要素）から根へ背景色を集め、不透明に当たったら止める。背景画像に当たったら絵
            const layers: [number, number, number, number][] = [];
            const fg = parse(cs.color);
            let picture = false, base: Element | null = null, alpha = fg[3];
            for (let n: Element | null = el; n; n = n.parentElement) {
                const ncs = getComputedStyle(n);
                if (ncs.backgroundImage !== 'none') { picture = true; break; }
                const c = parse(ncs.backgroundColor);
                if (c[3] > 0) layers.push(c);
                if (c[3] >= 1) { base = n; break; }
                alpha *= Number(ncs.opacity);
            }
            // 不透明な地より上で、文字に重なる絵（祖先でも子孫でもない img・背景画像の要素）があれば絵。
            // 画面に固定した絵（本文の #bg-stack）は、スクロールすればどの文字の下にも来るので、位置を見ずに重なる扱い
            if (!picture) {
                picture = pictures.some((p) => !p.contains(el) && !el.contains(p) && (!base || base.contains(p))
                    && (fixedPics.has(p) || overlap(p.getBoundingClientRect(), r)));
            }
            // 絵の上なら、絵より上の半透明の層だけを残す（不透明な地は絵の下にある）。絵でなく根まで不透明が無ければ、ブラウザの地（白）を敷く
            if (picture) { if (base) layers.pop(); } else if (!layers.length || (layers[layers.length - 1]?.[3] ?? 0) < 1) layers.push([255, 255, 255, 1]);
            out.push({ desc: desc(el), fg: fg.slice(0, 3), alpha, layers, picture, size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight) || 400 });
        }
        return out;
    }, viewportOnly);
}

/** WCAG のコントラスト比（color-contrast.spec.ts と同じ式） */
function contrast(fg: number[], bg: number[]): number {
    const lum = (rgb: number[]): number => {
        const [r = 0, g = 0, b = 0] = rgb.map((v) => {
            const c = v / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [hi = 0, lo = 0] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

/** 層（上から順）を、下から順に backdrop の上へ重ねた色 */
function composite(layers: number[][], backdrop: number[]): number[] {
    let [g0 = 0, g1 = 0, g2 = 0] = backdrop;
    for (let i = layers.length - 1; i >= 0; i--) {
        const [r = 0, gg = 0, b = 0, a = 0] = layers[i] ?? [];
        [g0, g1, g2] = [r * a + g0 * (1 - a), gg * a + g1 * (1 - a), b * a + g2 * (1 - a)];
    }
    return [g0, g1, g2];
}

/** 地 g の上での比（文字の不透明度のぶんだけ文字の色を地に混ぜてから比べる。color-contrast.spec.ts と同じ） */
function ratioOn(x: TextProbe, g: number[]): number {
    return contrast(x.fg.map((v, i) => v * x.alpha + (g[i] ?? 0) * (1 - x.alpha)), g);
}

/**
 * 判定。単色の地ならその比。絵の上なら、絵の代わりに黒から白までの灰色（5 刻み）を敷いて、いちばん悪い比を取る
 * （絵より上の半透明の層が濃ければ、絵が何色でも足りると言える。足りなければ「絵の色しだい」で決まらない＝対象外）
 */
function judge(x: TextProbe): { ratio: number; ground: number[]; need: number } {
    const need = x.size >= 24 || (x.size >= 18.66 && x.weight >= 700) ? 3 : 4.5;
    if (!x.picture) {
        const g = composite(x.layers.slice(0, -1), required(x.layers[x.layers.length - 1], '地の層'));
        return { ratio: ratioOn(x, g), ground: g, need };
    }
    let worst = { ratio: Infinity, ground: [0, 0, 0] };
    for (let v = 0; v <= 255; v += 5) {
        const g = composite(x.layers, [v, v, v]);
        const ratio = ratioOn(x, g);
        if (ratio < worst.ratio) worst = { ratio, ground: g };
    }
    return { ...worst, need };
}

for (const env of ENVS) {
    test.describe(`アクセシビリティの巡回（${env.name}）`, () => {
        test.use(env.use);
        for (const screen of SCREENS) {
            test(`${screen.name}：押せる範囲 24×24（間隔の例外を含む）と文字のコントラスト`, async ({ page }) => {
                await screen.open(page);
                const note = (type: string, description: string): void => { test.info().annotations.push({ type, description }); };
                const small: string[] = [];
                const low: string[] = [];

                const phases: Phase[] = screen.phases ?? [{ name: '', go: () => Promise.resolve() }];
                for (const phase of phases) {
                    await phase.go(page);
                    await settle(page);
                    const at = phase.name ? `［${phase.name}］` : '';

                    // 1. 押せる範囲
                    const t = await sweepTargets(page, phase.viewportOnly ?? false);
                    note(`${at}押せる範囲：測った部品`, String(t.measured));
                    if (t.spaced.length) note(`${at}押せる範囲：24 未満だが間隔の例外で合格`, `${t.spaced.length} 件：${t.spaced.join(' ／ ')}`);
                    if (t.inline.length) note(`${at}押せる範囲：文の中のリンク（例外）`, `${t.inline.length} 件`);
                    if (t.covered.length) note(`${at}押せる範囲：中心が覆われていて測らない`, `${t.covered.length} 件：${t.covered.join(' ／ ')}`);
                    small.push(...t.small.map((x) => `${at}${x}`));

                    // 2. 文字のコントラスト
                    await settle(page);
                    const texts = await collectTexts(page, phase.viewportOnly ?? false);
                    let solid = 0, pictureOk = 0;
                    const unknown: string[] = [];
                    for (const x of texts) {
                        const j = judge(x);
                        const line = `${at}${x.desc}：${j.ratio.toFixed(2)}（基準 ${j.need}・文字 rgb(${x.fg.join(', ')})・不透明度 ${x.alpha.toFixed(2)}・地 rgb(${j.ground.map(Math.round).join(', ')})・${x.size}px/${x.weight}）`;
                        if (!x.picture) {
                            solid++;
                            if (j.ratio < j.need) low.push(line);
                        } else if (j.ratio >= j.need) pictureOk++;
                        else unknown.push(x.desc);
                    }
                    note(`${at}コントラスト：単色の地で見た文字`, String(solid));
                    note(`${at}コントラスト：絵の上だが、絵が何色でも足りる文字`, String(pictureOk));
                    note(`${at}コントラスト：対象外（地が絵で単色に決まらない）`, `${unknown.length} 件${unknown.length ? `：${[...new Set(unknown)].slice(0, 40).join(' ／ ')}` : ''}`);
                }

                const sm = splitKnown(screen.name, '押せる範囲', small);
                const lo = splitKnown(screen.name, 'コントラスト', [...new Set(low)]);
                expect.soft(sm.rest, '押せる範囲が 24×24 未満で、間隔の例外にも当たらない部品').toEqual([]);
                expect.soft(lo.rest, 'コントラストが基準に届かない文字').toEqual([]);
                expect.soft([...sm.stale, ...lo.stale], '既知の違反（KNOWN）が見つからない＝直ったなら表から行を消す').toEqual([]);
            });
        }
    });
}
