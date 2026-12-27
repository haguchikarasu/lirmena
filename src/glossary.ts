/*
 * glossary.ts
 * 責務: 用語集（public/glossary.md）の取得・パース・検査と、一覧の描画（検索・五十音ナビ・相互参照）。
 *       資料シートの「用語」タブ（#glossary-overlay。ui/world-sheet が開く）と、用語集ページ（glossary-page.ts）で共用する。
 * export: 純関数 … KANA_ROWS / parseGlossary(md) / splitRefs(text, terms) / validateGlossary(g)
 *         DOM    … loadGlossary() / renderGlossary(ui, g) / flash(el) / mountGlossary(ui) / mountPanel(el) / handleEscape(e)
 * 依存: core/required だけ（DOM と import.meta.env.BASE_URL を読むリーフ。.dependency-cruiser.cjs の LEAF に入れてある）
 *       純関数部分はトップレベルで DOM に触れない＝Vitest（glossary.test.ts）から import できる
 *
 * md の書式（執筆/設定/公開/用語集.md の写し。書式は執筆側との契約＝design/modules/glossary.md）：
 *   # あ 〜 # わ        五十音の行見出し（KANA_ROWS の 10 個。あ→わ の順、飛ばすのは可、重複は不可）
 *   # 用語集             行名でない # はタイトル。最初の行見出しより前に 0〜1 回だけ許す（表示には使わない）
 *   ## 見出し語          1 項目の始まり。行見出しより前に置くとエラー
 *   【フェルブ語: eshka】 見出し語の直後に 0 行以上。言語名と綴り
 *   段落（空行区切り）／| 表 |／1. リスト   本文
 *   →見出し語            本文中のどこでも。その項目へのリンク。本文が「→X」1 行だけの項目は参照のみの項目
 *   並び順は md の記述順のまま（ソートしない）
 *
 * 「→」の区切り方は splitRefs 1 本に集約し、描画と検査が同じ関数を使う（描画ではリンクにならないのに検査は通る、
 * という食い違いを作らない）。→ の直後（空白は読み飛ばす）から最も長く前方一致する見出し語をリンクにし、
 * どの見出し語にも一致しない → は検査ではエラー・描画ではただの文字。
 *
 * 資料シートの「用語」タブ（templates/parts/world.html の #glossary-overlay。開閉は ui/world-sheet と ui/sheet）：
 *   - 中身は mountPanel() が初めて用語のタブを開いたときに作る。md もそのとき取得する＝開くまで読まない
 *     （全本文ページで 20KB を無駄に読まない。地図の画像と同じ）
 *   - Escape はシート（<dialog>）が閉じる。例外 2 つ（日本語の変換中・検索欄に文字があるとき）は handleEscape() が
 *     判定し、ui/sheet の onEscape として閉じる要求を止める
 *   - 検索語とスクロール位置は閉じても残す（同じ語を引き直しやすい）。ページを移れば消える＝保存はしない
 *
 * 「ページで開く」はシートの帯（ui/world-sheet）が持つ（人物・地図のタブと同じ場所に 1 つ）。
 *
 * 読み込む側は `import * as glossary from './glossary'` とする。
 */

import { required } from './core/required';

// ===== 純関数 =====

/** 五十音の行名（md の行見出し `# あ` などに使える値。この順で並ぶ） */
export const KANA_ROWS = ['あ', 'か', 'さ', 'た', 'な', 'は', 'ま', 'や', 'ら', 'わ'] as const;

export type GlossaryLang = { lang: string; word: string }
export type GlossaryBlock =
    | { type: 'p'; text: string }
    | { type: 'table'; rows: string[][] }
    | { type: 'ol'; items: string[] };
export type GlossaryEntry = {
    term: string;
    /** 要素 id（`g-見出し語`）。直リンク #g-見出し語 と相互参照の飛び先 */
    id: string;
    /** 属する五十音の行。行見出しより前に置かれた項目は '' */
    row: string;
    langs: GlossaryLang[];
    blocks: GlossaryBlock[];
    /** 本文が「→X」1 行だけの項目なら X、それ以外は null */
    alias: string | null;
}
export type Glossary = {
    entries: GlossaryEntry[];
    /** パース中に見つけた構造の違反（validateGlossary が他の違反と合わせて返す） */
    issues: string[];
}
export type GlossaryInline = { type: 'text'; text: string } | { type: 'ref'; term: string };

const ROW_SET: ReadonlySet<string> = new Set(KANA_ROWS);

/**
 * md 文字列を項目の配列にする。構造の違反（行見出しより前の項目・行見出しの重複や順序違反・タイトルの重複や
 * 途中出現）は issues に積んで続行する＝描画は壊れた md でも可能な範囲で行う。
 * parseGlossary(md: string): Glossary
 */
export function parseGlossary(md: string): Glossary {
    const lines = md.replace(/\r\n?/g, '\n').split('\n');
    const issues: string[] = [];
    const chunks: { term: string; row: string; raw: string[] }[] = [];
    let row = '';
    let rowIndex = -1;
    let titleSeen = false;

    lines.forEach((line, i) => {
        const at = `${i + 1} 行目`;
        const h2 = /^##\s+(.+?)\s*$/.exec(line);
        if (h2) {
            const term = required(h2[1], '見出し語');
            if (row === '') issues.push(`${at}：「${term}」が五十音の行見出し（# あ など）より前にある`);
            chunks.push({ term, row, raw: [] });
            return;
        }
        const h1 = /^#\s+(.+?)\s*$/.exec(line);
        if (h1) {
            const name = required(h1[1], '見出し');
            if (ROW_SET.has(name)) {
                const idx = KANA_ROWS.indexOf(name as typeof KANA_ROWS[number]);
                if (name === row || idx === rowIndex) issues.push(`${at}：行見出し「# ${name}」が重複している`);
                else if (idx < rowIndex) issues.push(`${at}：行見出し「# ${name}」が「# ${row}」より後ろにある（あ→わ の順）`);
                row = name;
                rowIndex = Math.max(rowIndex, idx);
            } else if (chunks.length || row !== '') {
                issues.push(`${at}：「# ${name}」は五十音の行名ではない（タイトルは最初の行見出しより前に 1 回だけ）`);
            } else if (titleSeen) {
                issues.push(`${at}：タイトル「# ${name}」が 2 回目`);
            } else {
                titleSeen = true;
            }
            return;
        }
        chunks[chunks.length - 1]?.raw.push(line);   // 最初の項目より前の行は捨てる
    });

    const entries = chunks.map(({ term, row, raw }): GlossaryEntry => {
        const langs: GlossaryLang[] = [];
        const blocks: GlossaryBlock[] = [];
        let para: string[] = [];
        const flush = (): void => {
            if (para.length) { blocks.push({ type: 'p', text: para.join('') }); para = []; }
        };

        const trimmed = raw.map(l => l.trim());
        const lineAt = (k: number): string => trimmed[k] ?? '';   // 範囲外は空の行＝表・番号付きの行の続きがそこで切れる
        for (let i = 0; i < trimmed.length; i++) {
            const line = lineAt(i);
            const lang = /^【(.+?)[:：]\s*(.+)】$/.exec(line);
            if (lang && !blocks.length && !para.length) { langs.push({ lang: required(lang[1], '言語'), word: required(lang[2], '綴り') }); continue; }
            if (line === '') { flush(); continue; }
            if (line.startsWith('|')) {
                flush();
                const rows: string[][] = [];
                for (; lineAt(i).startsWith('|'); i++) {
                    const cells = lineAt(i).replace(/^\||\|$/g, '').split('|').map(c => c.trim());
                    if (!cells.every(c => /^:?-+:?$/.test(c))) rows.push(cells);   // 区切り行 |---| を捨てる
                }
                i--;
                blocks.push({ type: 'table', rows });
                continue;
            }
            if (/^\d+\.\s/.test(line)) {
                flush();
                const items: string[] = [];
                for (; /^\d+\.\s/.test(lineAt(i)); i++) items.push(lineAt(i).replace(/^\d+\.\s+/, ''));
                i--;
                blocks.push({ type: 'ol', items });
                continue;
            }
            para.push(line);
        }
        flush();

        const [first] = blocks;
        const only = blocks.length === 1 && first?.type === 'p' ? /^→\s*(.+)$/.exec(first.text) : null;
        return { term, id: `g-${term}`, row, langs, blocks: only ? [] : blocks, alias: only ? required(only[1], '参照先') : null };
    });

    return { entries, issues };
}

/**
 * 本文を「地の文」と「→見出し語」に区切る。terms は見出し語の一覧（順不同。内部で長い順に照合する）。
 * どの見出し語にも一致しない → は地の文に残す（検査側は findUnresolvedRefs で拾う）。
 * splitRefs(text: string, terms: readonly string[]): GlossaryInline[]
 */
export function splitRefs(text: string, terms: readonly string[]): GlossaryInline[] {
    const byLength = _byLength(terms);
    const out: GlossaryInline[] = [];
    let buf = '';
    let i = 0;
    while (i < text.length) {
        const j = text.indexOf('→', i);
        if (j < 0) { buf += text.slice(i); break; }
        buf += text.slice(i, j);
        const m = _matchRef(text, j, byLength);
        if (m.term) {
            if (buf) { out.push({ type: 'text', text: buf }); buf = ''; }
            out.push({ type: 'ref', term: m.term });
            i = m.end;
        } else {
            buf += '→';
            i = j + 1;
        }
    }
    if (buf) out.push({ type: 'text', text: buf });
    return out;
}

const _byLength = (terms: readonly string[]): string[] => [...terms].sort((a, b) => b.length - a.length);

/**
 * text[j] の → に続く見出し語を照合する（→ の直後の空白は読み飛ばす・最も長く前方一致するもの）。
 * splitRefs（描画）と validateGlossary（検査）の両方がこれを使う＝区切り方が食い違わない。
 * 一致しなければ term は null、start は → の直後の最初の非空白文字の位置。
 */
function _matchRef(text: string, j: number, byLength: readonly string[]): { term: string | null; start: number; end: number } {
    let k = j + 1;
    while (text[k] === ' ' || text[k] === '　') k++;
    const term = byLength.find(t => text.startsWith(t, k)) ?? null;
    return { term, start: k, end: term ? k + term.length : k };
}

/** 項目の本文に現れる文字列（参照のみの項目は「→X」）を全部並べる。検索と検査が使う */
function _texts(e: GlossaryEntry): string[] {
    if (e.alias !== null) return [`→${e.alias}`];
    return e.blocks.flatMap(b => (b.type === 'p' ? [b.text] : b.type === 'ol' ? b.items : b.rows.flat()));
}

/**
 * md の契約違反を全部返す（空配列なら公開してよい）。parseGlossary の issues に、見出し語の重複・
 * 参照先の無い →・本文も参照先も無い項目を足す。glossary.test.ts が実ファイルに対して回す＝CI で公開を止める。
 * validateGlossary(g: Glossary): string[]
 */
export function validateGlossary(g: Glossary): string[] {
    const errors = [...g.issues];
    const terms = g.entries.map(e => e.term);
    const seen = new Set<string>();
    for (const t of terms) {
        if (seen.has(t)) errors.push(`見出し語「${t}」が重複している`);
        seen.add(t);
    }
    const byLength = _byLength(terms);
    for (const e of g.entries) {
        if (e.alias === null && e.blocks.length === 0) errors.push(`「${e.term}」に本文も参照先も無い`);
        for (const text of _texts(e)) {
            for (let j = text.indexOf('→'); j >= 0; j = text.indexOf('→', j + 1)) {
                const m = _matchRef(text, j, byLength);
                if (m.term) continue;
                const target = text.slice(m.start).split(/[\s。、→]/)[0];
                errors.push(`「${e.term}」の「→${target}」に一致する見出し語が無い`);
            }
        }
    }
    return errors;
}

// 検索の正規化：カタカナ→ひらがな・英字を小文字に。「えしゅか」でも「エシュカ」に当たる
const _normalize = (s: string): string =>
    s.toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));

// ===== DOM：取得 =====

let _loading: Promise<Glossary> | null = null;

/**
 * public/glossary.md を取得してパースする。結果はページ内で使い回す（2 回目以降は同じ Promise）。
 * 失敗したら次の呼び出しで取り直せるよう、キャッシュを捨てて reject する。
 * loadGlossary(): Promise<Glossary>
 */
export function loadGlossary(): Promise<Glossary> {
    _loading ??= fetch(`${import.meta.env.BASE_URL}glossary.md`)
        .then(res => {
            if (!res.ok) throw new Error(`glossary.md: HTTP ${res.status}`);
            return res.text();
        })
        .then(parseGlossary)
        .catch((err: unknown) => {
            _loading = null;
            throw err;
        });
    return _loading;
}

// ===== DOM：一覧の描画と結線 =====

export type GlossaryUi = {
    /** 一覧を入れる器（中身は作り直す） */
    list: HTMLElement;
    search: HTMLInputElement;
    /** 五十音ボタンを入れる器（中身は作り直す） */
    kana: HTMLElement;
    /** 件数表示（任意） */
    count?: HTMLElement;
    /** 相互参照で飛んだとき location.hash を書き換えるか（用語集ページ＝true／資料シート＝false） */
    updateHash?: boolean;
}

// 一覧の中で飛ぶときのスクロールの仕方。動きを減らす設定のときは滑らかにしない（その場で移る。着く位置は同じ）
// _scrollBehavior(): ScrollBehavior
function _scrollBehavior(): ScrollBehavior {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

function _el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
}

// 地の文と →見出し語 を DOM に並べる（innerHTML を使わない＝エスケープ漏れが原理的に起きない）
function _appendInline(parent: HTMLElement, text: string, terms: readonly string[]): void {
    for (const seg of splitRefs(text, terms)) {
        if (seg.type === 'text') { parent.append(seg.text); continue; }
        const a = _el('a', 'gl-ref', `→${seg.term}`);
        a.href = `#g-${seg.term}`;
        a.dataset.target = `g-${seg.term}`;
        parent.appendChild(a);
    }
}

function _renderEntry(e: GlossaryEntry, terms: readonly string[]): HTMLElement {
    const art = _el('article', 'gl-entry');
    art.id = e.id;
    art.dataset.search = _normalize([e.term, ...e.langs.map(l => l.word), ..._texts(e)].join('\n'));

    // 言語と綴りは見出し語の補足なので、見出し語と同じ行（header の中）に添える
    const head = _el('header', 'gl-head');
    head.appendChild(_el('h3', 'gl-term', e.term));
    if (e.langs.length) {
        const langs = _el('p', 'gl-langs');
        for (const l of e.langs) {
            const span = _el('span', 'gl-lang');
            span.append(_el('span', 'gl-lang-name', l.lang), _el('span', 'gl-lang-word', l.word));
            langs.appendChild(span);
        }
        head.appendChild(langs);
    }
    art.appendChild(head);

    if (e.alias !== null) {
        const p = _el('p', 'gl-alias');
        _appendInline(p, `→${e.alias}`, terms);
        art.appendChild(p);
        return art;
    }
    for (const b of e.blocks) {
        if (b.type === 'p') {
            const p = _el('p');
            _appendInline(p, b.text, terms);
            art.appendChild(p);
        } else if (b.type === 'ol') {
            const ol = _el('ol');
            for (const it of b.items) {
                const li = _el('li');
                _appendInline(li, it, terms);
                ol.appendChild(li);
            }
            art.appendChild(ol);
        } else {
            const table = _el('table', 'gl-table');
            const [headRow, ...bodyRows] = b.rows;
            const thead = _el('thead');
            const tr = _el('tr');
            for (const c of headRow ?? []) { const th = _el('th'); _appendInline(th, c, terms); tr.appendChild(th); }
            thead.appendChild(tr);
            const tbody = _el('tbody');
            for (const r of bodyRows) {
                const row = _el('tr');
                for (const c of r) { const td = _el('td'); _appendInline(td, c, terms); row.appendChild(td); }
                tbody.appendChild(row);
            }
            table.append(thead, tbody);
            art.appendChild(table);
        }
    }
    return art;
}

/**
 * 一覧を描き、検索欄・五十音ナビ・相互参照リンクを結線する。
 * renderGlossary(ui: GlossaryUi, g: Glossary): void
 */
export function renderGlossary(ui: GlossaryUi, g: Glossary): void {
    const terms = g.entries.map(e => e.term);
    ui.list.textContent = '';
    const groups: HTMLElement[] = [];
    for (const row of KANA_ROWS) {
        const list = g.entries.filter(e => e.row === row);
        if (!list.length) continue;
        const group = _el('section', 'gl-group');
        group.dataset.kana = row;
        group.appendChild(_el('h2', 'gl-row-head', row));
        for (const e of list) group.appendChild(_renderEntry(e, terms));
        ui.list.appendChild(group);
        groups.push(group);
    }
    const empty = _el('p', 'gl-empty', '該当する用語がありません');
    empty.hidden = true;
    ui.list.appendChild(empty);

    const entries = [...ui.list.querySelectorAll<HTMLElement>('.gl-entry')];

    // 五十音ナビ。絞り込み中に押されたら検索を解いてから飛ぶ
    ui.kana.textContent = '';
    const kanaBtns = KANA_ROWS.map(row => {
        const b = _el('button', 'gl-kana-btn', row);
        b.type = 'button';
        b.setAttribute('aria-label', `${row}行へ`);
        b.addEventListener('click', () => {
            if (ui.search.value) { ui.search.value = ''; applyFilter(); }
            groups.find(gr => gr.dataset.kana === row)?.scrollIntoView({ block: 'start', behavior: _scrollBehavior() });
        });
        ui.kana.appendChild(b);
        return b;
    });

    const applyFilter = (): void => {
        const q = _normalize(ui.search.value.trim());
        let shown = 0;
        for (const e of entries) {
            const hit = !q || (e.dataset.search ?? '').includes(q);
            e.hidden = !hit;
            if (hit) shown++;
        }
        for (const gr of groups) gr.hidden = !gr.querySelector('.gl-entry:not([hidden])');
        empty.hidden = shown > 0;
        kanaBtns.forEach((b, i) => {
            const gr = groups.find(x => x.dataset.kana === KANA_ROWS[i]);
            // 行が無いか、隠れていれば押せなくする（hidden の型は boolean と 'until-found' なので、false かどうかで見る）
            b.disabled = gr?.hidden !== false;
        });
        if (ui.count) ui.count.textContent = q ? `${shown} 件` : `全 ${entries.length} 語`;
    };
    ui.search.addEventListener('input', applyFilter);
    applyFilter();

    // 相互参照：飛び先が絞り込みで隠れていたら検索を解いてから飛ぶ。着地した項目を一瞬光らせる
    ui.list.addEventListener('click', (ev) => {
        const a = (ev.target as Element | null)?.closest<HTMLAnchorElement>('a.gl-ref');
        if (!a?.dataset.target) return;
        ev.preventDefault();
        const target = ui.list.ownerDocument.getElementById(a.dataset.target);
        if (!target) return;
        if (target.hidden) { ui.search.value = ''; applyFilter(); }
        target.scrollIntoView({ block: 'start', behavior: _scrollBehavior() });
        flash(target);
        if (ui.updateHash) history.replaceState(history.state, '', `#${a.dataset.target}`);
    });
}

/**
 * 着地した項目を一瞬光らせる（どこに着いたか分かるように）。アニメーションは _glossary.css の .gl-flash。
 * flash(el: HTMLElement): void
 */
export function flash(el: HTMLElement): void {
    el.classList.remove('gl-flash');
    el.getBoundingClientRect();   // レイアウトを計算させ、同じ項目に続けて飛んだときもアニメーションをやり直す
    el.classList.add('gl-flash');
}

/**
 * 取得して描画・結線まで済ませる（用語集ページの入口）。失敗したら一覧の位置に文言を出して reject する。
 * mountGlossary(ui: GlossaryUi): Promise<void>
 */
export async function mountGlossary(ui: GlossaryUi): Promise<void> {
    try {
        renderGlossary(ui, await loadGlossary());
    } catch (err) {
        _showError(ui);
        throw err;
    }
}

function _showError(ui: GlossaryUi): void {
    ui.list.textContent = '';
    ui.list.appendChild(_el('p', 'gl-empty', '用語集を読み込めませんでした。'));
    ui.search.disabled = true;
    ui.kana.textContent = '';
}

// ===== DOM：資料シートの「用語」タブ =====

let _search: HTMLInputElement | null = null;
let _ui: GlossaryUi | null = null;
let _mounted: Promise<void> | null = null;

/**
 * 器 el（資料シートの「用語」タブの中身 #glossary-overlay）に、頭（検索欄・五十音）と一覧を作り、
 * md を取得して描く。ui/world-sheet が用語のタブを開くたびに呼ぶ：1 回目だけ組み立てと取得をし、取得に失敗していたら
 * 取り直す（成功したあとは何もしない＝検索語とスクロール位置は閉じても残る。ページを移れば消える）。
 * 頭は一覧の外に置く（一覧だけがスクロールする）ので、五十音で飛んだ先の見出しが検索欄の裏に潜らない。
 * 検索欄（#glossary-search）は <search id="glossary-search-row"> で包んで頭に入れる（五十音は包まない）。
 * 欄には autocorrect="off"・autocapitalize="none"・spellcheck=false を付ける（autocomplete="off" は従来どおり）。
 * mountPanel(el: HTMLElement): void
 */
export function mountPanel(el: HTMLElement): void {
    if (!_ui) {
        // .gl-root はアクセント色（--gl-accent）を合成する器。検索欄・五十音・一覧のすべてがこの下にある（_glossary.css）
        const root = _el('article', 'gl-root');
        root.id = 'glossary-popup';

        const head = _el('header');
        head.id = 'glossary-popup-head';

        _search = _el('input', 'gl-search');
        _search.id = 'glossary-search';
        _search.type = 'search';
        _search.placeholder = '用語を検索（ひらがな可）';
        _search.autocomplete = 'off';
        _search.setAttribute('aria-label', '用語を検索');
        // 識別子に近い入力なので、文字の自動修正（綴り・大文字化）を止める
        _search.setAttribute('autocorrect', 'off');
        _search.setAttribute('autocapitalize', 'none');
        _search.spellcheck = false;

        // 検索欄は <search>（検索のランドマーク）で包む。五十音はジャンプ用なので包みに入れない
        const searchRow = _el('search');
        searchRow.id = 'glossary-search-row';
        searchRow.append(_search);

        const kana = _el('nav', 'gl-kana');
        kana.id = 'glossary-kana';
        kana.setAttribute('aria-label', '五十音');
        head.append(searchRow, kana);

        const list = _el('section', 'gl-list');
        list.id = 'glossary-popup-list';

        root.append(head, list);
        el.replaceChildren(root);
        _ui = { list, search: _search, kana };
    }
    const ui = _ui;
    _mounted ??= mountGlossary(ui).catch(() => {
        _mounted = null;   // 次に開いたとき取り直す
        ui.search.disabled = false;
    });
}

/**
 * 用語のタブを開いているときの Escape の扱い（ui/sheet の onEscape に渡す）。false を返すとシートを閉じない：
 *   - 日本語の変換中（e.isComposing）の Escape は変換の取り消し
 *   - 検索欄にフォーカスがあり文字が入っているときは、欄を消すだけ（2 回目の Escape で閉じる）。
 *     閉じる要求を止めると検索欄の既定の「Escape で欄を消す」も止まるので、ここで消して input を送り直す
 * handleEscape(e: KeyboardEvent): boolean
 */
export function handleEscape(e: KeyboardEvent): boolean {
    if (e.isComposing) return false;
    if (_search && document.activeElement === _search && _search.value !== '') {
        _search.value = '';
        _search.dispatchEvent(new Event('input', { bubbles: true }));
        return false;
    }
    return true;
}
