/*
 * html-contract.test.ts
 * 全シェル（ページの雛形 HTML）と断片（templates/parts/*.html）が守る書き方の静的検査。
 * ブラウザも DOM も使わず、ファイルを読んで文字列を調べるだけ（前例：head-contract.test.ts）。
 *
 * なぜ要るか：tsc / depcruise / ESLint は HTML を見ない。Playwright は挙動を見るが、書き方（属性の有無）は見ない。
 *
 * 見るもの：
 *   - インラインのイベントハンドラ属性（onerror・onclick など）が無い。処理は addEventListener で登録する
 *     （design/architecture.md「HTML の書き方」）
 *   - title 属性が無い（吹き出しはキーボードで出せない。名前は aria-label か見える文字で付ける）
 *   - role="tab" の要素に aria-controls が無い（読み上げソフトが使わない。タブと中身の対応は aria-labelledby で付ける）
 *   - 正の tabindex が無い（Tab は DOM の順に動かす。要件 08）
 *   - <nav> には名前がある（aria-label か aria-labelledby）。本文シェルと断片で <nav> にしてよいのは、ページを移る
 *     導線を持つ所だけ（ボタンを並べただけの所を「ナビゲーション」と読み上げさせない）
 *   - 本文シェル：開幕の「もどる」「読み進める」が <main> より前にある（開幕で最初の Tab が止まる先）、
 *     「読み込み中」に role を付けない（一時的な表示を読み上げさせない）、読書点マーカーは本文のすぐ後ろ・末尾の導線の前
 *     （Tab の順）で読み上げから隠さない、<main> は tabindex="-1"（器そのものを Tab の停止先にしない）、読書点の知らせの
 *     live region が最初からある
 *   - 設定の断片：「読書点の位置」のスライダーの行が「文字の太さ」の下・消去ボタンの上にあり、左端が「読み始め側」
 *   - 版種別スイッチ（目次・タイトルページ）は <legend> で始まる <fieldset> で、中は <label> で包んだチェックボックス
 *   - CSS：user-select の宣言の直前に、同じ値の -webkit-user-select がある（Safari は接頭辞つきしか読まない）
 *   - CSS：-webkit-backdrop-filter を手で書かない（接頭辞は build が付ける。両方書くと、build の圧縮が接頭辞なしのほうを消す）
 *   - CSS：用語集（_glossary.css）の :focus-visible の規則で輪郭線を消さない。タイトルページのボタンのホバーは
 *     無効なボタンに当たらない（:hover:not(:disabled)）
 *   - 開始タグと終了タグが入れ子の順に対応している（閉じ忘れ・閉じ違い・余分な閉じタグ）。空要素（img・input など）以外の
 *     `<div />` も閉じていないものとして拾う（HTML は / を無視する。<svg> の中だけは自己終了を認める）。
 *     閉じタグの崩れは 2 回、型検査も e2e も素通りして Codex のレビューでだけ見つかった（2026-12-01 の監査 escapes-1）
 *   - CSS（Android の実機でだけ出た不具合の不変条件）：html の overflow を hidden にしない・body の overflow は clip・
 *     body の高さは 100dvh・--story-height 系は svh（design/architecture.md の該当節。下の describe の冒頭）
 * 見ないもの：lirmena-draft/ のミラー（git 管理外で CI から参照できない）、pages() が生成する contents/（雛形から作る）
 */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { required } from './core/required';

// 正規表現の n 番目のグループ（必ず参加する前提のもの）を取り出す。無ければ throw
const grp = (m: RegExpMatchArray, i: number): string => required(m[i], `正規表現の ${i} 番目のグループ`);

const ROOT = resolve(__dirname, '..');

/** 検査する HTML：ルート直下のシェル・templates/ の雛形・templates/parts/ の断片 */
function htmlFiles(): string[] {
    const list = (dir: string): string[] =>
        readdirSync(resolve(ROOT, dir)).filter(f => f.endsWith('.html')).map(f => join(dir, f).replace(/\\/g, '/'));
    return [...list('.'), ...list('templates'), ...list('templates/parts')];
}

/** 検査する CSS：src/styles/ の全ファイル */
function cssFiles(): string[] {
    return readdirSync(resolve(ROOT, 'src/styles')).filter(f => f.endsWith('.css')).map(f => `src/styles/${f}`);
}

const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf-8').replace(/\r\n/g, '\n');

/** タグだけを見るために、コメントと <script>・<style> の中身を取り除く（説明文やコードに属性名が現れる） */
function stripNonMarkup(html: string): string {
    return html
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '<script></script>')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, '<style></style>');
}

/** 開始タグの中にある on* 属性を「タグ名 属性名」で返す */
function inlineHandlers(html: string): string[] {
    const found: string[] = [];
    for (const tag of stripNonMarkup(html).match(/<[a-zA-Z][^>]*>/g) ?? []) {
        const name = /^<([a-zA-Z][\w-]*)/.exec(tag)?.[1] ?? '';
        for (const m of tag.matchAll(/\s(on[a-z]+)\s*=/g)) found.push(`${name} ${m[1]}`);
    }
    return found;
}

/** 開始タグのうち、条件に合うものを「タグ名#id」で返す */
function tagsWhere(html: string, pred: (tag: string) => boolean): string[] {
    return (stripNonMarkup(html).match(/<[a-zA-Z][^>]*>/g) ?? []).filter(pred)
        .map(tag => `${/^<([a-zA-Z][\w-]*)/.exec(tag)?.[1] ?? ''}#${/\sid="([^"]*)"/.exec(tag)?.[1] ?? ''}`);
}

/** 開始タグを順に返す（コメントと script・style の中身は除く） */
const openTags = (html: string): string[] => stripNonMarkup(html).match(/<[a-zA-Z][^>]*>/g) ?? [];

/** 開始タグの id（無ければ undefined） */
const idOf = (tag: string): string | undefined => /\sid="([^"]*)"/.exec(tag)?.[1];

/** 中身を持たない要素（終了タグを書かない）。HTML の仕様の void elements */
const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/**
 * 開始タグと終了タグの対応の崩れを「行番号: 内容」で返す（無ければ空）。
 * 省略できる終了タグ（</p>・</li> など）も、このサイトでは必ず書く前提で、省略は崩れとして拾う。
 * 属性の値の中の > で切れないよう、引用符の中は読み飛ばす。<svg> の中だけは `<path />` のような自己終了を認める。
 */
function tagBalanceErrors(html: string): string[] {
    // 行番号を保つため、取り除く部分は改行だけを残して空白にする
    const blank = (s: string): string => s.replace(/[^\n]/g, ' ');
    const src = html
        .replace(/<!--[\s\S]*?-->/g, blank)
        .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/g, (_m, a: string, b: string, c: string) => a + blank(b) + c)
        .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/g, (_m, a: string, b: string, c: string) => a + blank(b) + c);
    const lineAt = (i: number): number => src.slice(0, i).split('\n').length;
    const stack: { name: string; line: number }[] = [];
    const errors: string[] = [];
    for (const m of src.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
        const close = grp(m, 1), rawName = grp(m, 2), rest = grp(m, 3);
        const name = rawName.toLowerCase();
        const line = lineAt(m.index);
        if (close) {
            const top = stack.pop();
            if (!top) errors.push(`${line}: </${name}> に対応する開始タグが無い`);
            else if (top.name !== name) errors.push(`${line}: </${name}> の前に <${top.name}>（${top.line} 行）が閉じていない`);
            if (top && top.name !== name) break;   // 1 つ崩れると後ろが全部ずれるので、最初の崩れだけを出す
            continue;
        }
        if (VOID_ELEMENTS.has(name)) continue;
        if (/\/\s*$/.test(rest)) {
            if (stack.some(t => t.name === 'svg')) continue;
            errors.push(`${line}: <${name} /> は閉じていない（HTML は / を無視する）`);
            break;
        }
        stack.push({ name, line });
    }
    if (!errors.length) for (const t of stack) errors.push(`${t.line}: <${t.name}> が閉じていない`);
    return errors;
}

/** role を上書きしていない <nav>（＝ナビゲーションとして読み上げられるもの）の開始タグ */
const navTags = (html: string): string[] => openTags(html).filter(tag => /^<nav[\s>]/.test(tag) && !/\srole\s*=/.test(tag));

/** user-select の宣言のうち、直前の宣言が同じ値の -webkit-user-select でないものを「値」で返す */
function unprefixedUserSelect(css: string): string[] {
    const decls = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?:^|[;{\s])(-webkit-user-select|user-select)\s*:\s*([^;}]+)/g)]
        .map(m => ({ prop: grp(m, 1), value: grp(m, 2).trim() }));
    return decls.filter((d, i) => d.prop === 'user-select'
        && !(decls[i - 1]?.prop === '-webkit-user-select' && decls[i - 1]?.value === d.value)).map(d => d.value);
}

describe('HTML の書き方の契約（全シェル・全断片）', () => {
    const files = htmlFiles();

    it('検査の対象に 6 シェルと断片が入っている', () => {
        expect(files).toEqual(expect.arrayContaining([
            'index.html', 'characters.html', 'map.html', 'glossary.html',
            'templates/reader.html', 'templates/title.html', 'templates/parts/settings.html',
        ]));
    });

    it('検出器が on* 属性を拾い、コメントと script の中身は拾わない', () => {
        const sample = '<!-- onerror="x" --><img id="a" onerror="this.hidden=true" /><script>el.onerror = f; var s = \'<a onclick="x">\';</script>';
        expect(inlineHandlers(sample)).toEqual(['img onerror']);
    });

    it.each(files)('%s にインラインのイベントハンドラ属性が無い', (file) => {
        expect(inlineHandlers(read(file))).toEqual([]);
    });

    it.each(files)('%s に title 属性が無い', (file) => {
        expect(tagsWhere(read(file), tag => /\stitle\s*=/.test(tag))).toEqual([]);
    });

    // <dialog> は role を自分で持つ。role="dialog" を書くと immersive.ts の「開いている」の判定に、閉じていても当たる
    it.each(files)('%s の <dialog> に role 属性・aria-modal が無い', (file) => {
        expect(tagsWhere(read(file), tag => /^<dialog\b/.test(tag) && /\s(role|aria-modal)\s*=/.test(tag))).toEqual([]);
    });

    it('本文シェルの初回の読み方選択（#firstrun-popup）は <dialog>', () => {
        expect(tagsWhere(read('templates/reader.html'), tag => /\sid="firstrun-popup"/.test(tag))).toEqual(['dialog#firstrun-popup']);
    });

    it('本文シェルの初回ガイド（#tutorial-popup）は <dialog>', () => {
        expect(tagsWhere(read('templates/reader.html'), tag => /\sid="tutorial-popup"/.test(tag))).toEqual(['dialog#tutorial-popup']);
    });

    // ポップアップは全部 <dialog>。手組みの role="dialog" があると、immersive.ts の「開いている」の判定（dialog[open]）から漏れる
    it.each(files)('%s に手組みのダイアログ（role="dialog"）が無い', (file) => {
        expect(tagsWhere(read(file), tag => /\srole="(dialog|alertdialog)"/.test(tag))).toEqual([]);
    });

    it.each(files)('%s のタブ（role="tab"）に aria-controls が無い', (file) => {
        expect(tagsWhere(read(file), tag => /\srole="tab"/.test(tag) && /\saria-controls\s*=/.test(tag))).toEqual([]);
    });

    it.each(files)('%s に正の tabindex が無い', (file) => {
        expect(tagsWhere(read(file), tag => /\stabindex="[1-9]\d*"/.test(tag))).toEqual([]);
    });

    it('検出器が、閉じ忘れ・閉じ違い・余分な閉じタグ・非空要素の自己終了を拾い、空要素・svg の中・属性の中の > は拾わない', () => {
        expect(tagBalanceErrors('<section><p>a</p></section>')).toEqual([]);
        expect(tagBalanceErrors('<div><img src="a" alt=""><input type="checkbox" /><br></div>')).toEqual([]);
        expect(tagBalanceErrors('<button aria-label="a > b"><svg viewBox="0 0 1 1"><path d="M0 0" /></svg></button>')).toEqual([]);
        expect(tagBalanceErrors('<!-- <div> --><script>const s = "<div>";</script><style>a>b{}</style>')).toEqual([]);
        expect(tagBalanceErrors('<section>\n<div>\n</section>')).toEqual(['3: </section> の前に <div>（2 行）が閉じていない']);
        expect(tagBalanceErrors('<div></div>\n</div>')).toEqual(['2: </div> に対応する開始タグが無い']);
        expect(tagBalanceErrors('<main>\n<p>a')).toEqual(['1: <main> が閉じていない', '2: <p> が閉じていない']);
        expect(tagBalanceErrors('<div id="a" />')).toEqual(['1: <div /> は閉じていない（HTML は / を無視する）']);
    });

    it.each(files)('%s の開始タグと終了タグが対応している', (file) => {
        expect(tagBalanceErrors(read(file))).toEqual([]);
    });

    it.each(files)('%s の <nav> には名前がある', (file) => {
        expect(navTags(read(file)).filter(tag => !/\saria-label(ledby)?="[^"]+"/.test(tag))).toEqual([]);
    });

    it('本文シェルで <nav> にするのは、本文末の進む導線とメニューだけ', () => {
        expect(navTags(read('templates/reader.html')).map(tag => idOf(tag) ?? tag)).toEqual(['btn-container-end', 'menu-container']);
    });

    // メニューは popover。開閉はブラウザが持つ（menu.ts は hidden を切り替えない。immersive.ts は :popover-open を読む）
    it('本文シェル：メニューのパネルは popover で、ボタンが commandfor で開閉し、パネルはボタンのすぐ後ろにある', () => {
        const html = read('templates/reader.html');
        const panel = openTags(html).filter(tag => idOf(tag) === 'menu-panel');
        expect(panel).toHaveLength(1);
        expect(panel[0]).toMatch(/^<div\s/);
        expect(panel[0]).toMatch(/\spopover="auto"/);
        expect(panel[0]).not.toMatch(/\shidden\b/);
        const toggle = openTags(html).filter(tag => idOf(tag) === 'menu-toggle');
        expect(toggle).toHaveLength(1);
        expect(toggle[0]).toMatch(/\scommandfor="menu-panel"/);
        expect(toggle[0]).toMatch(/\scommand="toggle-popover"/);
        expect(toggle[0]).not.toMatch(/\spopovertarget/);
        // 間に挟まるのはコメントと空白だけ
        expect(html).toMatch(/<button id="menu-toggle"[^>]*>[^<]*<\/button>\s*(?:<!--[\s\S]*?-->\s*)?<div id="menu-panel"/);
    });

    it.each(['settings', 'share', 'confirm', 'world'])('シートの断片 %s.html に <nav>（ナビゲーション）が無い', (name) => {
        expect(navTags(read(`templates/parts/${name}.html`))).toEqual([]);
    });

    it('本文シェル：開幕の「もどる」「読み進める」が <main> より前にある', () => {
        const ids = openTags(read('templates/reader.html')).map(idOf);
        expect(ids.indexOf('opening-back')).toBeGreaterThan(-1);
        expect(ids.indexOf('opening-back')).toBeLessThan(ids.indexOf('opening-start'));
        expect(ids.indexOf('opening-start')).toBeLessThan(ids.indexOf('main-container'));
    });

    // Tab の順は「本文 → 読書点 → 末尾のボタン → メニュー」（DOM の順）。読書点の位置は fixed なので置き場所で見た目は変わらない
    it('本文シェル：読書点マーカー（#reading-anchor）は #scene-content のすぐ後ろ・#btn-container-end の前にあり、読み上げから隠さない', () => {
        const tags = openTags(read('templates/reader.html'));
        const ids = tags.map(idOf).filter((id): id is string => id !== undefined);
        const i = ids.indexOf('reading-anchor');
        expect(i).toBeGreaterThan(-1);
        expect(ids[i - 1]).toBe('scene-content');
        expect(ids[i + 1]).toBe('btn-container-end');
        expect(tags.find(t => idOf(t) === 'reading-anchor')).not.toMatch(/\saria-hidden/);
    });

    // 器の中に Tab で止まる部品が無いとき、ブラウザがスクロールする器そのものを Tab の停止先にするのを止める
    it('本文シェル：<main id="main-container"> は tabindex="-1"', () => {
        const tag = openTags(read('templates/reader.html')).find(t => idOf(t) === 'main-container');
        expect(tag).toMatch(/^<main\s/);
        expect(tag).toMatch(/\stabindex="-1"/);
    });

    // 読書点をキーで動かしたときの知らせ。読み込み時から HTML にないと、最初の知らせを読み上げないことがある
    it('本文シェル：読書点の知らせ（#reading-anchor-status）は最初から aria-live="polite" で、見えないクラスが付いている', () => {
        const tag = openTags(read('templates/reader.html')).find(t => idOf(t) === 'reading-anchor-status');
        expect(tag).toMatch(/\saria-live="polite"/);
        expect(tag).toMatch(/\sclass="sr-only"/);
        expect(read('src/styles/_misc.css')).toMatch(/\.sr-only\s*\{/);
    });

    // 設定シート：「読書点の位置」は「文字の太さ」の行の下・消去ボタンの上。左が「読み始め側」（0）、右が「読み終わり側」（100）
    it('設定の断片：「読書点の位置」のスライダーの行が「文字の太さ」の下・消去ボタンの上にある', () => {
        const html = stripNonMarkup(read('templates/parts/settings.html'));
        const weight = html.indexOf('name="fontWeight"');
        const row = html.indexOf('settings-row--range');
        const data = html.indexOf('class="settings-data"');
        expect(weight).toBeGreaterThan(-1);
        expect(row).toBeGreaterThan(weight);
        expect(data).toBeGreaterThan(row);
        const input = /<input type="range" id="([\w-]+)" min="0" max="100" step="1">/.exec(html);
        expect(input).not.toBeNull();
        expect(html).toContain(`<label class="settings-row__label" for="${required(input, '読書点の位置のスライダー')[1]}">読書点の位置</label>`);
        const ends = [...html.slice(row, data).matchAll(/<span>([^<]+)<\/span>/g)].map(m => m[1]);
        expect(ends).toEqual(['読み始め側', '読み終わり側']);
    });

    it('本文シェル：「読み込み中」に role を付けない', () => {
        const tag = openTags(read('templates/reader.html')).find(t => idOf(t) === 'loading');
        expect(tag).toBeDefined();
        expect(tag).not.toMatch(/\srole\s*=/);
    });
});

describe('HTML の書き方の契約：名前・見出し・読み上げ', () => {
    it('タイトルページの話名は <h1>（<p> ではない）', () => {
        const tags = openTags(read('templates/title.html'));
        expect(tags.some(t => /^<h1[\s>]/.test(t) && idOf(t) === 'title-screen-ep-title')).toBe(true);
        expect(tags.some(t => /^<p[\s>]/.test(t) && idOf(t) === 'title-screen-ep-title')).toBe(false);
    });

    // 表紙ギャラリー（要件 06-7）：先頭の絵は横スクロールの領域の中に静的に置き、src 属性を書かない（プリロードスキャナが
    // 第1巻の絵を先読みして、stage 2 以上の読者に差し替えが見える）。取得の優先度は上げたまま。
    // 以前の隣の枠（#idx-hero-slide-peer・#idx-hero-peer）は作らない（過去の巻の枠は index.ts が足す）
    it('目次のヒーロー：#idx-hero-track の中に #idx-hero-img があり、src 属性が無く fetchpriority="high"', () => {
        const html = stripNonMarkup(read('index.html'));
        const inner = /<div id="idx-hero-track"[^>]*>([^]*?)<\/div>/.exec(html);
        expect(inner).not.toBeNull();
        const heroTrack = required(inner, '#idx-hero-track');
        expect(openTags(required(heroTrack[0], '#idx-hero-track の全体'))[0]).toMatch(/\stabindex="-1"/);
        const tags = openTags(required(heroTrack[1], '#idx-hero-track の中身'));
        const im = tags.find(t => idOf(t) === 'idx-hero-img') ?? '';
        expect(im).not.toBe('');
        expect(im).not.toMatch(/\ssrc\s*=/);
        expect(im).toMatch(/\sfetchpriority="high"/);
        // 雛形に置く枠は先頭の 1 枚だけ（未来の巻はもちろん、過去の巻の枠も HTML に書かない）
        expect(tags.filter(t => /\bclass="[^"]*\bidx-hero-slide\b/.test(t))).toHaveLength(1);
        // 先頭の枠の「スライド」の名前は雛形に書かない（表紙が 2 枚以上のときだけ index.ts が付ける。1 枚で「1 / 1 スライド」と読ませない）
        const slide = tags.find(t => idOf(t) === 'idx-hero-slide') ?? '';
        expect(slide).not.toBe('');
        expect(slide).not.toMatch(/\s(role|aria-roledescription|aria-label)\s*=/);
        expect(html).not.toContain('idx-hero-slide-peer');
        expect(html).not.toContain('idx-hero-peer');
    });

    it('目次の「読み込み中」に role を付けない', () => {
        const tag = openTags(read('index.html')).find(t => idOf(t) === 'idx-hero-loading');
        expect(tag).toBeDefined();
        expect(tag).not.toMatch(/\srole\s*=/);
    });

    it('資料ページの「もどる」の名前は、見えている文字（#wp-mark）を含む', () => {
        const html = read('templates/parts/world-nav.html');
        const back = openTags(html).find(t => idOf(t) === 'wp-back') ?? '';
        const label = /\saria-label="([^"]*)"/.exec(back)?.[1] ?? '';
        const mark = /<span id="wp-mark"[^>]*>([^<]*)<\/span>/.exec(html)?.[1] ?? '';
        expect(mark).not.toBe('');
        expect(label).toContain(mark);
    });

    it('用語集ページの検索欄（#gl-search）は <search> の中にあり、文字の自動修正を止めている', () => {
        const html = stripNonMarkup(read('glossary.html'));
        const inner = /<search[\s>][^]*?<\/search>/.exec(html)?.[0] ?? '';
        expect(inner).not.toBe('');
        const input = openTags(inner).find(t => idOf(t) === 'gl-search') ?? '';
        expect(input).not.toBe('');
        expect(input).toMatch(/\sautocorrect="off"/);
        expect(input).toMatch(/\sautocapitalize="none"/);
        expect(input).toMatch(/\sspellcheck="false"/);
        // 五十音（ジャンプ用）は検索ではないので <search> に入れない
        expect(inner).not.toContain('id="gl-kana"');
    });

    // 版種別スイッチ（目次とタイトルページに同じ markup の複製がある。文字と並びの一致は e2e/changelog-filter.spec.ts）
    it.each([
        ['index.html', 'content-changelog-filter'],
        ['templates/title.html', 'title-screen-changelog-filter'],
    ])('%s：版種別スイッチ（#%s）は <legend> で始まる <fieldset> で、中は <label> で包んだチェックボックス 3 つ', (file, id) => {
        const html = stripNonMarkup(read(file));
        const inner = new RegExp(`<fieldset id="${id}">([^]*?)</fieldset>`).exec(html)?.[1] ?? '';
        expect(inner.trim()).toMatch(/^<legend>[^<]+<\/legend>/);
        const boxes = [...inner.matchAll(/<label><input type="checkbox" name="kind" value="(\w+)"( checked)?>[^<]+<\/label>/g)];
        expect(boxes.map(m => `${m[1]}${m[2] ?? ''}`)).toEqual(['major checked', 'minor checked', 'patch']);
        // 名前は legend が付ける（aria-label を重ねない）。状態はチェックボックスが持つ（aria-pressed のボタンに戻さない）
        expect(inner).not.toMatch(/<button|aria-pressed/);
    });
});

/** 指定セレクタ（カンマ区切りの 1 つと完全一致）の規則の中にある content 宣言の値を返す */
function contentOf(css: string, selector: string): string[] {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const out: string[] = [];
    for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!grp(m, 1).split(',').some(sel => sel.trim() === selector)) continue;
        const c = /(?:^|[;\s])content\s*:\s*([^;}]+)/.exec(grp(m, 2))?.[1];
        if (c) out.push(c.trim());
    }
    return out;
}

describe('CSS の書き方の契約（src/styles）：読み上げ', () => {
    it.each([
        ['src/styles/_misc.css', '.hold-body li::before'],
        ['src/styles/toc-page.css', 'a.cl-ep-link::after'],
        ['src/styles/toc-page.css', '#idx-links a::after'],
        ['src/styles/_map.css', '.mv-open::after'],
    ])('%s の %s は、飾りの文字を読み上げから外す（content: "…" / ""）', (file, selector) => {
        const found = contentOf(read(file), selector);
        expect(found.length).toBeGreaterThan(0);
        for (const c of found) expect(c).toMatch(/\/\s*(""|'')$/);
    });

    it.each(cssFiles())('%s に負の order が無い（見た目だけ入れ替えると、Tab と読み上げの順と食い違う）', (file) => {
        expect(read(file).replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/\border\s*:\s*-\d/);
    });
});

describe('CSS の書き方の契約（src/styles）', () => {
    it('検出器が、接頭辞つきが無い・値が違う user-select を拾う', () => {
        expect(unprefixedUserSelect('a{-webkit-user-select:none;user-select:none}')).toEqual([]);
        expect(unprefixedUserSelect('a{user-select: none;} b{-webkit-user-select:none; user-select:text}')).toEqual(['none', 'text']);
        expect(unprefixedUserSelect('/* user-select: none */ a{color:red}')).toEqual([]);
    });

    it.each(cssFiles())('%s の user-select には同じ値の -webkit-user-select が並んでいる', (file) => {
        expect(unprefixedUserSelect(read(file))).toEqual([]);
    });

    // vite 8 の CSS の圧縮（Lightning CSS）は、同じ規則に両方あると -webkit- つきだけを残す＝Chrome と Firefox でぼかしが消える
    // （2026-12-27 に見た目の比較で見つけた）。backdrop-filter だけを書けば、build が両方を出す
    it.each(cssFiles())('%s に -webkit-backdrop-filter を手で書いていない', (file) => {
        expect(read(file).replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/-webkit-backdrop-filter/);
    });
});

/** 文字の大きさを決める宣言（font-size・font の一括指定・文字サイズ用の変数）のうち、根の文字サイズに
 *  ついて行かない値（px、または rem・em・% を含まない値）を「セレクタ { 宣言 }」で返す。
 *  inherit などのキーワードと var() は対象外（参照先の変数を別に見る） */
function fixedFontSizes(css: string): string[] {
    const found: string[] = [];
    for (const r of rulesOf(css)) {
        for (const m of r.body.matchAll(/(?:^|[;\s])(font-size|font|--font-size[\w-]*|--fs-[\w-]+)\s*:\s*([^;]+)/g)) {
            const value = grp(m, 2).trim();
            // font の一括指定は「大きさ/行の高さ」より前だけを見る（行の高さは単位なしの数）
            const size = m[1] === 'font' ? (value.split('/')[0] ?? value) : value;
            if (/^(inherit|initial|unset|revert|smaller|larger)$/.test(size) || size.startsWith("var(")) continue;
            if (/\dpx\b/.test(size) || !/\d(rem|em|%)/.test(size)) found.push(`${r.selectors.join(', ')} { ${m[1]}: ${value} }`);
        }
    }
    return found;
}

/** html・:root だけを相手にした規則にある font-size の値 */
function rootFontSizes(css: string): string[] {
    return rulesOf(css).filter(r => r.selectors.some(s => /^(html|:root)$/.test(s)))
        .flatMap(r => [...r.body.matchAll(/(?:^|[;\s])font-size\s*:\s*([^;]+)/g)].map(m => grp(m, 1).trim()));
}

/* 文字の大きさは、ブラウザの既定の文字サイズ（根の文字サイズ）について行く（architecture.md「文字の大きさ」）。
   px で止めてよいのは、字を図形として使っている所だけ */
describe('CSS の書き方の契約（src/styles）：文字の大きさ', () => {
    /** 字を図形として使っていて、入れ物の大きさが px で決まっている所（読み上げからは隠すか、名前を別に持つ） */
    const GLYPHS = [
        '.idx-hero-nav { font: 26px/1 serif }',                          // 表紙の送りボタンの ‹ ›（丸 52px の中）
        '.share-logo { font: 700 18px/1 system-ui, sans-serif }',        // 共有のロゴ 𝕏（丸 44px の中）
        '.share-logo--line { font-size: 11px }',                         // 共有のロゴ LINE（同上）
        '#idx-hero-rule { font-size: 1.5cqh }',                          // 表紙の飾り罫の印（表紙の高さに比例）
    ];

    it('検出器が、px の font-size・font・文字サイズ用の変数を拾い、rem と inherit は拾わない', () => {
        expect(fixedFontSizes('a{font-size:14px} b{font: 700 11px/1.3 serif} c{--fs-s: 15.4px} d{font-size: min(11px, 5cqi)} e{font-size:2cqh}'))
            .toEqual(['a { font-size: 14px }', 'b { font: 700 11px/1.3 serif }', 'c { --fs-s: 15.4px }', 'd { font-size: min(11px, 5cqi) }', 'e { font-size: 2cqh }']);
        expect(fixedFontSizes('a{font-size:0.875rem} b{font: inherit; font-size: 0.5em} c{font: 700 0.7rem/1.3 serif} d{font-size: var(--x)} e{font-size: min(0.7rem, 5cqi)} /* font-size: 9px */'))
            .toEqual([]);
    });

    it('検出器が、html・:root の font-size を拾う', () => {
        expect(rootFontSizes('html, body { font-size: 16px } :root { --font-size: 1rem } body { font-size: 1rem }')).toEqual(['16px']);
        expect(rootFontSizes(':root{font-size:100%}')).toEqual(['100%']);
    });

    it('文字の大きさに px が無い（図形として使う字だけが例外）', () => {
        expect(cssFiles().flatMap(f => fixedFontSizes(read(f))).sort()).toEqual([...GLYPHS].sort());
    });

    it.each(cssFiles())('%s は html・:root に font-size を置かない', (file) => {
        expect(rootFontSizes(read(file))).toEqual([]);
    });
});

/** 規則を { セレクタの並び, 宣言 } で返す（コメントは除く。@media の中の規則も 1 段だけ拾う） */
function rulesOf(css: string): { selectors: string[]; body: string }[] {
    const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
    return [...src.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .map(m => ({ selectors: grp(m, 1).split(',').map(s => s.trim()), body: grp(m, 2) }));
}

describe('CSS の書き方の契約（src/styles）：フォーカスとホバー', () => {
    it('検出器が、:focus-visible の規則の outline: none を拾う', () => {
        const css = 'a:hover, a:focus-visible { outline: none } b:focus-visible { outline: 2px solid red } c { outline: none }';
        const found = rulesOf(css).filter(r => r.selectors.some(s => s.includes(':focus-visible')) && /outline\s*:\s*none/.test(r.body));
        expect(found.map(r => r.selectors[0])).toEqual(['a:hover']);
    });

    // 用語集・メニュー（R2-08）：枠や下線・地の色の変化だけでは、フォーカスの位置が見えにくい。輪郭線で示す
    it.each(['_glossary.css', '_ui.css'])('%s の :focus-visible の規則に outline: none が無い', (file) => {
        const bad = rulesOf(read(`src/styles/${file}`))
            .filter(r => r.selectors.some(s => s.includes(':focus-visible')) && /(?:^|[;\s])outline\s*:\s*none/.test(r.body));
        expect(bad.map(r => r.selectors.join(', '))).toEqual([]);
    });

    // タイトルページ（R2-15）：無効なリンクにマウスを乗せても、押せそうな見た目（地が濃くなる）にしない
    it('_title.css の「本文を読む」「前の話へ」のホバーは、無効なリンクに当たらない', () => {
        const hovers = rulesOf(read('src/styles/_title.css'))
            .flatMap(r => r.selectors)
            .filter(s => /#btn-title-(enter|prev):hover/.test(s));
        expect(hovers.length).toBeGreaterThan(0);
        for (const s of hovers) expect(s).toMatch(/:hover:not\(\[aria-disabled="true"\]\)/);
    });
});

describe('HTML の書き方の契約：ページを移る導線はリンク', () => {
    // 行き先（href）は公開状態で決まるので、雛形には書かず nav.ts / title.ts が実行時に入れる（決める所は state.ts だけ）。
    // 押したときの扱い（ふつうのクリックはフェードして移る・Ctrl などは新しいタブ）は e2e/nav-links.spec.ts
    it.each([
        ['templates/reader.html', ['btn-next', 'btn-afterword']],
        ['templates/title.html', ['btn-title-enter', 'btn-title-prev']],
    ] as const)('%s：遷移の導線は <a> で、雛形に href・aria-label を書かない', (file, ids) => {
        const tags = openTags(stripNonMarkup(read(file)));
        for (const id of ids) {
            const tag = tags.find(t => idOf(t) === id) ?? '';
            expect(tag, `#${id}`).toMatch(/^<a[\s>]/);
            expect(tag, `#${id}`).not.toMatch(/\s(href|aria-label|tabindex)=/);
        }
    });
});

/**
 * 規則を { セレクタの並び, 宣言, 囲んでいる @media の条件（外側から） } で返す（コメントは除く。入れ子は何段でも追う）。
 * @media 以外の @ 規則（@keyframes・@font-face など）の中身は返さない。
 */
function rulesWithMedia(css: string): { selectors: string[]; body: string; media: string[] }[] {
    const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const out: { selectors: string[]; body: string; media: string[] }[] = [];
    const stack: { prelude: string; isMedia: boolean; skip: boolean }[] = [];
    let buf = '';
    for (const ch of src) {
        if (ch === '{') {
            const prelude = buf.trim();
            buf = '';
            const parentSkip = stack[stack.length - 1]?.skip ?? false;
            const isAt = prelude.startsWith('@');
            const isMedia = /^@media\b/.test(prelude);
            stack.push({ prelude, isMedia, skip: parentSkip || (isAt && !isMedia) });
        } else if (ch === '}') {
            const top = stack.pop();
            if (top && !top.skip && !top.prelude.startsWith('@')) {
                out.push({
                    selectors: top.prelude.split(',').map(s => s.trim()),
                    body: buf,
                    media: stack.filter(s => s.isMedia).map(s => s.prelude.replace(/\s+/g, ' ')),
                });
            }
            buf = '';
        } else {
            buf += ch;
        }
    }
    return out;
}

/** 宣言の並びから、指定のプロパティ（完全一致）の値を返す */
function declValues(body: string, prop: string): string[] {
    return [...body.matchAll(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+)`, 'g'))].map(m => grp(m, 1).trim());
}

const NO_PREF = /prefers-reduced-motion:\s*no-preference/;
const REDUCE = /prefers-reduced-motion:\s*reduce/;
// 動き（移動・拡大・回転・大きさ）に当たる transition の対象。色・不透明度は入れない
const SPATIAL = /\b(scale|rotate|translate|transform|height)\b/;

/** 動きを減らす設定の基準（design/architecture.md）を見る CSS＝全部 */
function motionCssFiles(): string[] {
    return cssFiles();
}

/** src/ の .ts（テストを除く） */
function tsFiles(): string[] {
    const walk = (dir: string): string[] => readdirSync(resolve(ROOT, dir), { withFileTypes: true }).flatMap(d => {
        const rel = `${dir}/${d.name}`;
        if (d.isDirectory()) return d.name === 'test-support' ? [] : walk(rel);
        return d.name.endsWith('.ts') && !d.name.endsWith('.test.ts') ? [rel] : [];
    });
    return walk('src');
}

describe('CSS・TS の書き方の契約：動きを減らす設定', () => {
    it('検出器が、入れ子の @media を数え、@keyframes の中身を規則として返さない', () => {
        const css = 'a { transition: scale 1s } @media (prefers-reduced-motion: no-preference) { b { transition: rotate 1s } } '
            + '@keyframes k { from { color: red } } @media (min-width: 1px) { @media (prefers-reduced-motion: reduce) { c { transition: none } } }';
        const rules = rulesWithMedia(css);
        expect(rules.map(r => [r.selectors[0], r.media.length])).toEqual([['a', 0], ['b', 1], ['c', 2]]);
        expect(required(required(rules[2], 'ルール 2').media[1], 'ルール 2 の media 1')).toMatch(REDUCE);
    });

    it.each(motionCssFiles())('%s：拡大・回転・移動・高さの transition は prefers-reduced-motion: no-preference の中にだけある', (file) => {
        const bad = rulesWithMedia(read(file))
            .filter(r => !r.media.some(m => NO_PREF.test(m)))
            .filter(r => [...declValues(r.body, 'transition'), ...declValues(r.body, 'transition-property')].some(v => SPATIAL.test(v)))
            .map(r => r.selectors.join(', '));
        expect(bad).toEqual([]);
    });

    it.each(motionCssFiles())('%s：reduce の分岐で transition・animation を none にしない（色の変化まで止まる。動きは no-preference で足す）', (file) => {
        const bad = rulesWithMedia(read(file))
            .filter(r => r.media.some(m => REDUCE.test(m)))
            .filter(r => [...declValues(r.body, 'transition'), ...declValues(r.body, 'animation')].some(v => v === 'none'))
            .map(r => r.selectors.join(', '));
        expect(bad).toEqual([]);
    });

    it('_glossary.css：着地の .gl-flash に reduce の分岐と枠線が無い（クラスは次の着地まで外れないので、枠線が残り続ける）', () => {
        const flash = rulesWithMedia(read('src/styles/_glossary.css')).filter(r => r.selectors.includes('.gl-flash'));
        expect(flash.length).toBeGreaterThan(0);
        expect(flash.filter(r => r.media.some(m => REDUCE.test(m)))).toEqual([]);
        for (const r of flash) expect(declValues(r.body, 'outline')).toEqual([]);
    });

    it.each(tsFiles())("%s：behavior: 'smooth' を裸で書かない（動きを減らす設定のときは 'auto' にする）", (file) => {
        expect(read(file)).not.toMatch(/behavior\s*:\s*['"]smooth['"]/);
    });
});

describe('CSS の書き方の契約：余白のリセット', () => {
    // 全要素（*）に margin・padding を掛けない。ブラウザ標準の余白を消すのは _reset.css の @layer reset だけで、要素を名指しする
    const STAR_SPACING = /(?:^|[\s,}])\*(?:::?[\w-]+)?\s*(?:,[^{}]*)?\{[^}]*\b(?:margin|padding)[\w-]*\s*:/;

    it('検出器が、* に余白を掛けた規則を拾い、要素を名指しした規則は拾わない', () => {
        expect(STAR_SPACING.test('*, *::before { box-sizing: border-box; margin: 0 }')).toBe(true);
        expect(STAR_SPACING.test('a { color: red } *::after { padding-inline: 0 }')).toBe(true);
        expect(STAR_SPACING.test('*, *::before { box-sizing: border-box } p, ul { margin: 0 }')).toBe(false);
        expect(STAR_SPACING.test('.a > * + * { color: red } h1 { margin: calc(1px * 2) }')).toBe(false);
    });

    it.each(cssFiles())('%s：全要素（*）に margin・padding を掛けない', (file) => {
        expect(STAR_SPACING.test(read(file).replace(/\/\*[\s\S]*?\*\//g, ''))).toBe(false);
    });

    it('_reset.css：余白のリセットは @layer reset の中にあり、index.css と toc.css が読む', () => {
        const reset = read('src/styles/_reset.css').replace(/\/\*[\s\S]*?\*\//g, '').trim();
        expect(reset.startsWith('@layer reset {')).toBe(true);
        expect(reset).toMatch(/\bdialog, \[popover\] \{\s*margin: 0;\s*padding: 0;/);
        for (const entry of ['src/styles/index.css', 'src/styles/toc.css']) expect(read(entry)).toContain("@import './_reset.css';");
    });

    it('層に入っているのは _reset.css だけ（ほかの CSS を層に入れると、層の外の指定に必ず負ける）', () => {
        const layered = cssFiles().filter(f => /@layer\b/.test(read(f).replace(/\/\*[\s\S]*?\*\//g, '')));
        expect(layered).toEqual(['src/styles/_reset.css']);
    });
});

describe('CSS の値の写し：進捗バーの色は目次のアクセントと同じ', () => {
    // 進捗バー（_base.css の --progress-fill-color）は、目次のアクセント（toc.css の --idx-accent）と同じ彩度・明度で出す。
    // 目次は _base.css を読まないので値は 2 か所にある＝ここで一致を見る
    const base = read('src/styles/_base.css');
    const toc = read('src/styles/toc.css');
    /** 既定の明度と、stage 3〜5 で上書きする明度（[既定, 3, 4, 5]） */
    const lightness = (css: string, name: string): string[] => [
        new RegExp(`^\\s*${name}:\\s*([\\d.]+%);`, 'm').exec(css)?.[1] ?? '既定が無い',
        ...[3, 4, 5].map(n => new RegExp(`data-story-stage="${n}"\\][^}]*${name}:\\s*([\\d.]+%)`).exec(css)?.[1] ?? `stage ${n} が無い`),
    ];

    it('明度が、既定と stage 3〜5 の上書きまで一致する', () => {
        expect(lightness(toc, '--idx-accent-l')).toEqual(['57%', '68%', '68%', '70%']);
        expect(lightness(base, '--stage-accent-l')).toEqual(lightness(toc, '--idx-accent-l'));
    });

    it('彩度が一致し、進捗バーはその彩度・明度で色を作る', () => {
        const tocS = /--idx-accent:\s*hsl\(var\(--stage-hue\) ([\d.]+%) var\(--idx-accent-l\)\)/.exec(toc)?.[1];
        expect(tocS).toBe('91%');
        expect(/--stage-accent-s:\s*([\d.]+%)/.exec(base)?.[1]).toBe(tocS);
        expect(base).toContain('--progress-fill-color: hsl(var(--stage-hue) var(--stage-accent-s) var(--stage-accent-l));');
    });
});

describe('CSS の不変条件：Android の実機でだけ出た不具合（ビューポートの単位と overflow）', () => {
    // 正典：design/architecture.md「ビューポート高さの単位は vh 単独で使わない」の (1)(2)(6)(7)。
    // PC と自動テストのブラウザでは vh・svh・dvh が同じ値になり、overflow による root scroller の昇格も起きないので、
    // 崩しても e2e は通る。実機で 3 回、公開してから見つかった（2026-12-01 の監査 escapes-2）。ここでは書き方だけを見る

    /** 要素そのものが html・:root・body の規則か（子孫・疑似要素〈::before など〉を指すセレクタは除く）。返すのは 'html' か 'body' */
    const rootSubject = (sel: string): 'html' | 'body' | undefined => {
        if (sel.includes('::')) return undefined;
        const m = /^(html|:root|body)((?:[.[:#][^\s>+~]*)?)$/.exec(sel);
        if (!m) return undefined;
        return m[1] === 'body' ? 'body' : 'html';
    };
    const all = cssFiles().flatMap(file => rulesWithMedia(read(file)).map(r => ({ file, ...r })));
    const overflowValues = (body: string): string[] =>
        ['overflow', 'overflow-y', 'overflow-x', 'overflow-block', 'overflow-inline'].flatMap(p => declValues(body, p));

    it('検出器：html・:root・body そのものの規則だけを拾い、子孫を指す規則は拾わない', () => {
        expect(['html', ':root', 'html[data-device="sp"]', 'body', 'body.wp-root', required('html, body'.split(', ')[1], 'body')].map(rootSubject))
            .toEqual(['html', 'html', 'html', 'body', 'body', 'body']);
        expect(['html.is-immersive #main-container', 'body > main', '.sheet-body', 'html *', 'body.wp-root::before'].map(rootSubject))
            .toEqual([undefined, undefined, undefined, undefined, undefined]);
    });

    // (6)：ビューポートの overflow-y が hidden だと、Chrome は「引っぱって更新」を止める（2026-10-04 に実際に止まった）
    it('html・:root の overflow を hidden にしない（全 CSS）', () => {
        const bad = all.filter(r => r.selectors.some(s => rootSubject(s) === 'html') && overflowValues(r.body).some(v => /\bhidden\b/.test(v)));
        expect(bad.map(r => `${r.file}: ${r.selectors.join(', ')}`)).toEqual([]);
    });

    // (6)(7)：body の hidden・fixed もビューポートへ伝わり、同じく「引っぱって更新」を止める
    it('body の overflow を hidden にせず、position: fixed にしない（全 CSS）', () => {
        const bad = all.filter(r => r.selectors.some(s => rootSubject(s) === 'body')
            && (overflowValues(r.body).some(v => /\bhidden\b/.test(v)) || declValues(r.body, 'position').includes('fixed')));
        expect(bad.map(r => `${r.file}: ${r.selectors.join(', ')}`)).toEqual([]);
    });

    // (6)：本文の内側のスクロールで Android の Chrome がアドレスバーを隠し、背景が滑って本文が跳ぶのを、
    // 「祖先がはみ出しを切り取っている」で止めている。html は visible 以外（auto）、body は clip
    it('_base.css：html は overflow: auto、body は overflow: clip（どの @media の中でもない）', () => {
        const base = rulesWithMedia(read('src/styles/_base.css')).filter(r => r.media.length === 0);
        const of = (sel: string): string[] => base.filter(r => r.selectors.includes(sel)).flatMap(r => declValues(r.body, 'overflow'));
        expect(of('html')).toEqual(['auto']);
        expect(of('body')).toEqual(['clip']);
    });

    // (2)：中央寄せの親（body）だけが dvh で可視領域に合わせる。100%（ICB）だとバーの裏へ下端が回る
    it('_base.css：本文ページの body の高さは 100dvh', () => {
        const base = rulesWithMedia(read('src/styles/_base.css')).filter(r => r.media.length === 0 && r.selectors.length === 1 && r.selectors[0] === 'body');
        expect(base.flatMap(r => declValues(r.body, 'height'))).toEqual(['100dvh']);
    });

    // (1)(5)：読書エリアの高さは svh で固定する（dvh だとバーの出入りで縦書きが組み直され、読書位置が飛ぶ）
    it('--story-height・--story-height-full は、どこで宣言しても svh の値だけ', () => {
        const decls = all.flatMap(r => ['--story-height', '--story-height-full']
            .flatMap(p => declValues(r.body, p).map(v => `${r.file}: ${r.selectors.join(', ')} ${p}: ${v}`)));
        expect(decls.length).toBeGreaterThanOrEqual(3);   // :root の 2 つと、スマホの上書き
        expect(decls.filter(d => !/: \d+(\.\d+)?svh$/.test(d))).toEqual([]);
    });

    // (1)：vh はモバイルでは常に可視領域より大きい。svh・dvh・lvh のどれかを選んで書く
    it('単位 vh を単独で使わない（全 CSS。コメントは除く）', () => {
        const bad = cssFiles().flatMap(file => [...read(file).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/[\d.]vh\b/g)].map(() => file));
        expect(bad).toEqual([]);
    });
});
