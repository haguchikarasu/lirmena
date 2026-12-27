/*
 * body-syntax.ts
 * 責務: 本文テキスト（sec の本文・あとがき）の記法の書き損じを見つける純関数群。
 *       parser.ts は記法の誤り（不正な値・未知のキー・閉じていないルビ）を黙って既定値やリテラルに戻すので、
 *       公開する本文については build でここが止める（story-integrity の (s)(t)(u) から呼ばれる）。
 * export: bgImageFiles(text: string): string[]   — @@BG:ファイル名…@@ のファイル名（スタブを除く・出現順・重複あり）
 *         hasStubTag(text: string): boolean      — 制作用のスタブタグ @@BG:stub=…@@ を含むか
 *         checkBodySyntax(text: string): string[] — 記法の書き損じ（行番号つきの人間可読な文の配列。空なら問題なし）
 * 依存: なし（document・fs に触らない。core 層）
 *
 * 規則の正典は要件 05-1（背景遷移タグ・シーンパラメータ）・05-2（ルビ）・05-3（縦中横）・05-5（傍点）。
 * タグとルビの切り出しは parser.ts と同じ正規表現を使う（parser.ts は prod・draft・エディタの 3 者で
 * バイト一致を見ているので、ここから import せず写す。写しが食い違うと「parser は読めるのにここが落とす」か
 * その逆になる＝変えるときは両方を見る）。
 *
 * checkBodySyntax が見るもの：
 *   - @@…@@ の形：@@BG@@ / @@BG:…@@ として読めない @@ や @BG が残っていないか（閉じ忘れ・@ の数の誤り・未知のタグ）
 *   - @@BG:…@@ の第 1 トークン（ファイル名）が空でないか
 *   - シーンパラメータ：`キー=値` の形か、キーが xpos / ypos / dim だけか、同じキーが 2 回無いか、
 *     値が半角のパーセント表記（位置は軸の合うキーワードも可）か。範囲外（120% など）は要件どおりクランプされるので通す
 *   - 先頭行が【スタブ】（エディタの未執筆の目印）でないか
 *   - ルビと縦中横の記号が対になっているか：parser がリテラルに戻す単独の | ^ が残っていないか（読みの閉じ忘れ
 *     |漢字《かんじ も、ここで | が単独になって見つかる）、縦中横 ^…^ が行をまたいでいないか（はぐれた ^ が偶数個あると
 *     対に見えてしまうため。縦中横は 2〜3 桁の数字用＝要件 05-3）、全角の ｜ でルビを書いていないか（全角はルビにならない）。
 *     単独の 《 》 は書き損じにしない（要件 05-5 が「本文中のリテラル文字として表示」と定めている）
 *   - 傍点 《《…》》 の閉じ忘れ：傍点として読まれなかった 《《 か 》》 が残っていないか、傍点の中身・ルビの読みに 《 が
 *     入っていないか（《《傍点と言って《《刃》》 は、閉じ忘れが次の傍点まで飲み込んで 1 つの傍点に見えてしまうため）。
 *     このため、リテラルの入れ子 《外《内》》 も止まる
 */

// parser.ts の tagRe と同じ（第 1 グループ＝タグの中身。@@BG@@ なら undefined）
const TAG_RE = /@@BG(?::([^@]+))?@@/g;
// parser.ts の tokenize と同じ並び。最後の [|^《》] が「単独の記号」＝リテラルに戻る書き損じ
const TOKEN_RE = /\|([^《\n]+)《([^》\n]+)》|《《([^》\n]+)》》|\^([^^]+)\^|\n\n|\n|[^|^《》\n]+|[|^《》]/g;

const STUB_PREFIX = 'stub=';
const POSITION_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
    xpos: ['left', 'right'],
    ypos: ['top', 'bottom'],
    dim: [],
};
const PERCENT_RE = /^-?\d+(?:\.\d+)?%$/;

// 改行を \n にそろえる（parser.ts と同じ）
function _normalize(text: string): string {
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

// index の位置が何行目か（1 始まり）
function _lineAt(src: string, index: number): number {
    let line = 1;
    for (let i = 0; i < index && i < src.length; i++) {
        if (src.charCodeAt(i) === 10) line++;
    }
    return line;
}

// タグの中身（@@BG: と @@ の間）の第 1 トークン＝ファイル名を返す。@@BG@@ なら null
function _tagFile(inner: string | undefined): string | null {
    if (inner === undefined) return null;
    const [file = ''] = inner.split(':');   // split は必ず 1 つ以上返す
    return file;
}

// @@BG:ファイル名…@@ のファイル名を出現順に返す（スタブ・@@BG@@・空のファイル名は除く）。
// bgImageFiles(text: string): string[]
export function bgImageFiles(text: string): string[] {
    const files: string[] = [];
    for (const m of _normalize(text).matchAll(TAG_RE)) {
        const file = _tagFile(m[1]);
        if (file === null || file.length === 0 || file.startsWith(STUB_PREFIX)) continue;
        files.push(file);
    }
    return files;
}

// 制作用のスタブタグ（@@BG:stub=ラベル@@）を含むか。
// hasStubTag(text: string): boolean
export function hasStubTag(text: string): boolean {
    for (const m of _normalize(text).matchAll(TAG_RE)) {
        const file = _tagFile(m[1]);
        if (file?.startsWith(STUB_PREFIX)) return true;
    }
    return false;
}

// シーンパラメータ 1 個の値の形を見る。正しければ null、誤りなら理由
// keywords はそのキーで書ける語（POSITION_KEYWORDS の値）
function _checkParamValue(key: string, keywords: readonly string[], value: string): string | null {
    const v = value.trim();
    if (keywords.includes(v)) return null;
    if (PERCENT_RE.test(v)) return null;
    const allowed = keywords.length === 0 ? 'パーセント表記（例 35%）' : `パーセント表記（例 70%）か ${keywords.join(' / ')}`;
    let hint = '';
    if (/[０-９％．]/.test(v)) hint = '。全角の数字・％は使えない';
    else if (/^-?\d+(?:\.\d+)?$/.test(v)) hint = '。% の書き忘れ';
    return `${key}=${value} は不正（${allowed}のみ${hint}）`;
}

// 本文の記法の書き損じを返す。各文は「N 行目: …」で始まる。
// checkBodySyntax(text: string): string[]
export function checkBodySyntax(text: string): string[] {
    const src = _normalize(text);
    const errors: string[] = [];

    // 先頭行の【スタブ】
    const [firstLine = ''] = src.split('\n', 1);   // split は必ず 1 つ返す
    if (firstLine.startsWith('【スタブ】')) {
        errors.push('1 行目: 先頭行が【スタブ】（未執筆の目印）のまま');
    }

    // タグ：中身を見て、タグの間の本文を区間として集める。parser はタグで本文を区切ってから記法を読むので、
    // 記法の検査も区間ごとに行う（タグをまたいだ |基@@BG:a@@《よみ》 は、parser ではルビにならない）
    const segments: { start: number; text: string }[] = [];
    let last = 0;
    for (const m of src.matchAll(TAG_RE)) {
        const at = m.index;
        const line = _lineAt(src, at);
        segments.push({ start: last, text: src.slice(last, at) });
        last = at + m[0].length;
        if (m[1] === undefined) continue; // @@BG@@（黒背景）はパラメータを取らない
        const [file = '', ...params] = m[1].split(':');   // split は必ず 1 つ以上返す
        if (file.length === 0) {
            errors.push(`${line} 行目: ${m[0]} のファイル名が空`);
            continue;
        }
        const seen = new Set<string>();
        for (const token of params) {
            const eq = token.indexOf('=');
            const key = eq <= 0 ? '' : token.slice(0, eq).trim();
            if (eq <= 0) {
                errors.push(`${line} 行目: ${m[0]} の「${token}」は キー=値 の形でない`);
                continue;
            }
            const keywords = Object.prototype.hasOwnProperty.call(POSITION_KEYWORDS, key) ? POSITION_KEYWORDS[key] : undefined;
            if (keywords === undefined) {
                errors.push(`${line} 行目: ${m[0]} の ${key} は未知のキー（xpos / ypos / dim のみ）`);
                continue;
            }
            if (seen.has(key)) {
                errors.push(`${line} 行目: ${m[0]} で ${key} が 2 回書かれている`);
                continue;
            }
            seen.add(key);
            const reason = _checkParamValue(key, keywords, token.slice(eq + 1));
            if (reason !== null) errors.push(`${line} 行目: ${m[0]} の ${reason}`);
        }
    }
    segments.push({ start: last, text: src.slice(last) });

    // タグの形：タグとして読めなかった @@ か @BG が残っている（@BG:a.avif@ のように @ が 1 個ずつでも、parser は
    // タグと読まずに本文へ文字のまま出す）。同じ行に何個あっても 1 件にまとめる
    const badLines = new Set<number>();
    for (const seg of segments) {
        for (const m of seg.text.matchAll(/@@|@BG/gi)) badLines.add(_lineAt(src, seg.start + m.index));
    }
    for (const line of badLines) {
        errors.push(`${line} 行目: タグとして読めない @@ か @BG がある（閉じ忘れ・@ の数・未知のタグ）`);
    }

    for (const seg of segments) {
        const lineOf = (i: number): number => _lineAt(src, seg.start + i);
        // 全角の ｜ で書いたルビ。報告したら空白に置き換え、下の検査で同じ箇所を二重に出さない
        const text = seg.text.replace(/｜[^《\n]+《[^》\n]+》/g, (s, at: number) => {
            errors.push(`${lineOf(at)} 行目: 全角の ｜ はルビにならない（半角の | を使う）: ${s}`);
            return ' '.repeat(s.length);
        });
        // ルビ・縦中横：単独の | ^ は parser がリテラルに戻す＝書き損じ。単独の 《 》 は要件 05-5 でリテラル表示が正規なので見ない
        // 傍点：2 つ続けて残った 《《 》》 と、中身に紛れた 《 を見る。同じ行に何個あっても 1 件にまとめる
        const brokenBouten = new Set<number>();
        for (const m of text.matchAll(TOKEN_RE)) {
            const at = m.index;
            if (m[0] === '|' || m[0] === '^') {
                errors.push(`${lineOf(at)} 行目: 対になっていない ${m[0]}（ルビ |基《よみ》・縦中横 ^…^ の書き損じ）`);
            } else if (m[4]?.includes('\n')) {
                errors.push(`${lineOf(at)} 行目: 縦中横 ^…^ が行をまたいでいる（^ の書き損じ）`);
            } else if (m[2]?.includes('《') || m[3]?.includes('《') || ((m[0] === '《' || m[0] === '》') && text[at + 1] === m[0])) {
                brokenBouten.add(lineOf(at));
            }
        }
        for (const line of brokenBouten) {
            errors.push(`${line} 行目: 傍点 《《…》》 かルビの 《 》 の数が合わない（閉じ忘れなど）`);
        }
    }

    return errors;
}
