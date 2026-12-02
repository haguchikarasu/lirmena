/*
 * tutorial.ts
 * 責務: 読書点（基準点）チュートリアル。常時アンカーマーカーの表示とドラッグ移動、初回ガイドのカルーセル。
 * export: init(): void ／ open(opts?: { opener?: HTMLElement | null }): void ／ openIfFirstVisit(): boolean ／ reposition(): void
 *         showAnchorChange(): void … 読書点がマーカーの外（設定のスライダー）で変わったとき：置き直し・背景の追従・線を少し表示
 *         resolveAnchorKey(input: AnchorKeyInput): number | null … キーの解釈だけの純関数（読書点を何 % 動かすか。テストからも使う）
 *         type AnchorKeyInput
 * 依存: axis.ts（進行軸・書字方向の解決）／ settings.ts（読書点の所有者。ドロップ・キーで setReadingAnchor() を呼んで永続化）／
 *       body-focus.ts（鑑賞モードで見えなくなった三角形のフォーカスを本文へ移す。opening.ts・nav.ts と共有）
 *
 * 読書点の値の所在（要件 06-12 / 06-4）:
 *   基準点の位置は CSS 変数 --reading-anchor（本文表示幅＝#main-container 幅基準の連続 %）を単一の源とする。
 *   settings.ts が所有・永続化し、bg.ts は CSS 変数を読むのみ。tutorial.ts はドラッグで setter を呼ぶ。
 *
 * 常時アンカー（#reading-anchor）:
 *   - #main-container の box を基準に px で配置する（bg.ts の読書点と同一基準を保つため CSS % 直指定はしない）。
 *     進行軸の位置（縦書き=left／横書き=top）に加え、直交軸の span（縦書き=top/height／横書き=left/width）も
 *     #main-container の rect に合わせる（マーカー＝本文表示エリアの進行直交端いっぱい）。配置軸の解決は axis が担う。
 *   - 見た目は「本文表示エリア両端の三角形（縦書き=上下▽/△／横書き=左右▷/◁、常時表示）＋それを結ぶ線（動かしているあいだだけ表示：ドラッグ中・キーボードのフォーカス中・スライダーで動かしたあと少し）」。
 *     線(.reading-anchor-line)は pointer-events: none（本文スクロールを妨げない）。形状・向きの切替は CSS（html[data-writing-mode]）。
 *   - ドラッグの掴み手は両端の三角形(.reading-anchor-cap、pointer-events を持つ <button>)。tutorial.ts が線・三角形を
 *     生成して #reading-anchor に追加する。どちらの三角形からでもドラッグ開始できる。
 *   - 進行軸方向（縦書き=左右／横書き=上下）にドラッグで自由移動。ドラッグ中は --reading-anchor をライブ更新し、#main-container に
 *     合成 scroll イベントを dispatch して bg.ts のクロスフェード中点を即追従させる（bg を import しない＝疎結合）。
 *   - ドロップ時に settings.setReadingAnchor() で連続値を永続化（スナップ・丸めなし）。
 *   - #reading-anchor は DOM の上で #scene-content のすぐ後ろ・#btn-container-end の前にある（templates/reader.html）＝Tab の順は
 *     「本文 → 読書点 → 末尾のボタン → メニュー」。位置は fixed なので置き場所で見た目は変わらない。
 *
 * キーボード（要件 08）:
 *   - Tab で止まるのは読み始め側の三角（.reading-anchor-cap--top。tabindex を付けない＝ボタンの既定）だけ。名前は
 *     「読書点を移動（矢印キーで動かせます）」。もう一方の三角は tabindex="-1" で、読み上げからも隠す（aria-hidden）。
 *   - 開幕と鑑賞モードのあいだは CSS が visibility: hidden にする＝Tab で止まらない（_progress.css。JS で tabindex は切り替えない）。
 *     見えなくなったとき三角にフォーカスがあれば移す：開幕へ戻ったら「読み進める」（#opening-start）、鑑賞モードなら本文
 *     （<html> の class を MutationObserver で見る。_onRootClass）。
 *   - フォーカスがあるとき、画面の向きのとおりに動かす（resolveAnchorKey）：縦書きは → で増やし ← で減らす、横書きは ↑ で
 *     増やし ↓ で減らす（値は大きいほど読み始め側）。1 回 2%、Shift つきで 10%。0〜100 に収める（settings がクランプ）。
 *     Ctrl・Alt・Meta つきと、縦書きの ↑↓・横書きの ←→ は受けない（keyscroll.ts が本文を動かす）。受けたキーは
 *     preventDefault（keyscroll は defaultPrevented を見て手を引く）。動かしたらドラッグと同じく置き直して合成 scroll を送る。
 *   - 動かしたら見えない知らせ（#reading-anchor-status。aria-live="polite"）に向きだけを書き、ANNOUNCE_MS で消す（数値は読ませない）。
 *   - キーボードのフォーカスがあるあいだ（:focus-visible）は結ぶ線を出す（CSS）。
 *
 * 設定のスライダー（ui/settings-panel）で読書点が変わったときは、settings.ts の onReadingAnchorChange を main.ts が
 *   showAnchorChange() へつなぐ（settings → tutorial の import は張れない＝tutorial が settings を読むので循環する）。
 *   置き直し・合成 scroll に加え、#reading-anchor に .is-adjusting を付けて線を出し、最後の変化から ADJUST_LINE_MS で外す。
 *
 * 初回ガイド: KEY_TUTORIAL_SEEN 未設定時のみ表示し、表示後フラグを立てる。判定と表示は openIfFirstVisit() が持ち、
 *   init() では出さない（呼ぶ順序は main.ts が決める＝読み方ダイアログ firstrun.ts の後に開く）。
 *   再表示は menu.ts の「チュートリアル」が open() を呼ぶ。
 * ガイドカルーセル: ステップ（バッジ・見出し・本文・CSS 図解・案内役立ち絵）は STEPS から tutorial.ts が生成する
 *   （#tutorial-popup は空の <dialog> で、本文シェルに中身は持たない）。**器そのものがカード**で、showModal() で開く。
 *   閉じる・戻る/次へ・ドット・立ち絵は _buildShell() で一度だけ作り、送り操作は _update() で中身だけ差し替える
 *   （カードを作り直さない＝出現アニメの再発なし）。
 *   デバイス×書字方向（図解の三角の向き等）は CSS の html[data-device][data-writing-mode] が解決する（device を
 *   import しない＝疎結合）。立ち絵の background-image は public 参照を import.meta.env.BASE_URL で JS 注入する。
 *   カード/見出し帯の高さは _measureMax() で全ステップ最大に固定（送ってもサイズ・絵の位置が動かない）。
 *   操作: カード地クリックで次へ／最後で閉じる、背景クリック・×・Escape で閉じる、戻る/次へボタンで前後。
 *
 * <dialog> の showModal() に任せているもの（自分では書かない）: 裏を操作できなくする・Tab を中に留める・Esc で閉じる・
 *   最前面の層に出す・暗幕（::backdrop）。最初のフォーカスは「次へ」の autofocus（Enter・Space でそのまま読み進められる）。
 *   **器に role="dialog"・aria-modal を付けない**（<dialog> が自分で持つ）。名前は見出し（#tutorial-title）を aria-labelledby で指す。
 * 背景クリックで閉じる判定は手書き（closedby="any" は使わない：タッチで閉じたあとの click が下のページへ抜ける。
 *   ui/sheet.ts と同じ判定）。背景（::backdrop）のクリックは dialog 自身に届くので、座標が器の矩形の外かで見分ける。
 * モーダルにできない環境（器が <dialog> でない・showModal() が無い）では開かない（既読フラグも立てない）。
 */

import * as axis from './axis';
import * as settings from './settings';
import { focusBody } from './body-focus';
import { required } from './core/required';

// 全シェルの <head> early ブロック（localStorage の代用品）もこのキー名を持つ＝改名するときは両方直す（design/architecture.md）
const KEY_TUTORIAL_SEEN = 'lirmena.tutorialSeen';

// 立ち絵（public/img/tutorial/）の参照ベース。menu.ts のキャラ画像と同じ import.meta.env.BASE_URL 流儀。
const IMG_BASE = `${import.meta.env.BASE_URL}img/tutorial/`;

// カードと画面の端のあいだに空ける長さ（_tutorial.css の #tutorial-popup の max-height: calc(100dvh - 48px) の半分）。
// カード高の頭打ち算出に使う。
const OVERLAY_PAD = 24;

// 読書点のキー操作：1 回で動かす量（%）と、Shift つきの量。
const KEY_STEP = 2;
const KEY_STEP_SHIFT = 10;
// 読み上げの知らせを消すまで（ms）。消しておくと、同じ向きへ続けて動かしたときも書き直しになる。
const ANNOUNCE_MS = 1000;
// 設定のスライダーで動かしたあと、結ぶ線を出しておく長さ（ms）。動かしている間は出たまま（変化のたびに延ばす）。
const ADJUST_LINE_MS = 1200;
// 読み始め側の三角の名前（キーボードで動かせることを含める）。
const CAP_LABEL = '読書点を移動（矢印キーで動かせます）';

let _marker: HTMLElement | null = null;
let _container: HTMLElement | null = null;
let _dragging = false;
let _activeGrip: HTMLElement | null = null;
let _topCap: HTMLButtonElement | null = null;
let _status: HTMLElement | null = null;
let _announceTimer = 0;
let _adjustTimer = 0;
let _rootObserver: MutationObserver | null = null;

// 読書点のキーの解釈に要る入力（keyscroll.ts の KeyInput と同じ形）。
export type AnchorKeyInput = {
    key: string;
    shift: boolean;
    ctrl: boolean;
    alt: boolean;
    meta: boolean;
    mode: axis.WritingMode;
}

// ── 初回ガイド（カルーセル） ─────────────────────────────────────────
type FigureKind = 'anchor' | 'drag' | 'menu';
type Step = {
    badge: string;
    title: string;
    body: string;              // innerHTML（<em>/<ruby> を含む）
    figure: FigureKind | null; // CSS 図解の種類。null は図解なし（立ち絵のみ）
}

// ステップ定義。文言・図解の種類のみを持ち、向き（縦/横）や端末差は CSS が解決する。
const STEPS: Step[] = [
    {
        badge: 'ようこそ',
        title: 'この物語の読み方',
        body: 'このたびは<em><ruby>輝くもの<rt>リルメナ</rt></ruby></em>をお読みいただき、ありがとうございます。ここではこのサイトの使い方を簡単にご案内します。数ステップなので、まずは目を通してみてください。',
        figure: null,
    },
    {
        badge: '読書点',
        title: '「読書点」ってなに？',
        body: '本文の端にある2つの三角形を<em>読書点</em>と呼びます。背景の絵は、<em>この読書点を基準にして</em>移り変わります。読書点のあたりで本文を読むと、背景がちょうど良いところで切り替わります。',
        figure: 'anchor',
    },
    {
        badge: '読書点',
        title: '読書点は動かせる',
        body: '三角形を<em>つまんでドラッグ</em>すると、読書点を好きな位置に動かせます。ご自身が<em>普段文章を追いかけている場所</em>に置いてお使いください。<em>設定</em>の「読書点の位置」や、キーボード（Tab で選んで矢印キー）でも動かせます。',
        figure: 'drag',
    },
    {
        badge: 'メニュー',
        title: '右下のメニュー',
        body: '画面右下のボタンを開くと、<em>設定</em>や<em>栞</em>、<em>人物</em>などが見れます。設定では<em>文字の大きさ</em>、<em>縦書き / 横書き</em>の切り替え、段落間の<em>空行の有無</em>などが変更できます。',
        figure: 'menu',
    },
    {
        badge: 'それでは',
        title: 'さあ、読みはじめましょう',
        body: 'それでは、<em><ruby>輝くもの<rt>リルメナ</rt></ruby></em>をお楽しみください。この案内は、右下メニューの<em>チュートリアル</em>からいつでも見返せます。',
        figure: null,
    },
];

type ShellRefs = {
    head: HTMLElement;
    badge: HTMLElement;
    title: HTMLElement;
    text: HTMLElement;
    figslot: HTMLElement;
    prev: HTMLElement;
    next: HTMLElement;
    dots: HTMLElement[];
}

let _popup: HTMLDialogElement | null = null;
let _el: ShellRefs | null = null;
// 閉じたときにフォーカスを戻す先（メニューから開いたとき。押された項目は閉じたパネルの中でもう見えない）
let _opener: HTMLElement | null = null;
let _step = 0;
let _cardMinH = 0;   // 全ステップ最大のカード自然高（px）。0 の間は min-height を当てない＝自然高
let _headMinH = 0;   // 全ステップ最大の見出し帯の高さ（px）。head を固定してメディア帯（絵）の位置を揃える
let _resizeTimer = 0;

// 常時アンカーを表示してドラッグ・キーを結線し、ガイドの器を組み立てる（初回のガイドは openIfFirstVisit）。main.ts が起動時に呼ぶ。
// init(): void
export function init(): void {
    _container = document.getElementById('main-container');
    _marker = document.getElementById('reading-anchor');
    _status = document.getElementById('reading-anchor-status');
    _topCap = null;
    _buildShell();

    if (_marker && _container) {
        const line = document.createElement('span');
        line.className = 'reading-anchor-line';
        _marker.appendChild(line);

        for (const pos of ['top', 'bottom'] as const) {
            const cap = document.createElement('button');
            cap.type = 'button';
            cap.className = `reading-anchor-cap reading-anchor-cap--${pos}`;
            cap.addEventListener('pointerdown', _onPointerDown);
            if (pos === 'top') {
                // 読み始め側：キーボードで動かせる（Tab の停止先＝ボタンの既定のまま）
                cap.setAttribute('aria-label', CAP_LABEL);
                cap.addEventListener('keydown', _onCapKeyDown);
                _topCap = cap;
                // 隠れるフェードの 0.45 秒（visibility: hidden になる前）は、まだ Tab が三角に止まりうる。
                // 止まったら、class が変わったときと同じ先へ移す（opening.ts の開幕のボタンと同じ安全網）
                cap.addEventListener('focus', _onRootClass);
            } else {
                // 読み終わり側：ドラッグ専用。Tab で止めず、同じ働きの部品を 2 度読ませない
                cap.tabIndex = -1;
                cap.setAttribute('aria-hidden', 'true');
            }
            _marker.appendChild(cap);
        }

        _marker.hidden = false;
        _positionMarker();
        window.addEventListener('resize', _positionMarker);

        _rootObserver?.disconnect();
        _rootObserver = new MutationObserver(_onRootClass);
        _rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    }

}

// キーの組み合わせと書字方向から、読書点を何 % 動かすかを決める（正＝読み始め側へ）。受けないキーは null。
// 縦書きは → ＋・← −、横書きは ↑ ＋・↓ −（画面の向きのとおり。値は大きいほど読み始め側＝縦書きは右、横書きは上）。
// 量は KEY_STEP、Shift つきで KEY_STEP_SHIFT。Ctrl・Alt・Meta つきと、縦書きの ↑↓・横書きの ←→ は null（keyscroll に任せる）。
// resolveAnchorKey(input: AnchorKeyInput): number | null
export function resolveAnchorKey(input: AnchorKeyInput): number | null {
    if (input.ctrl || input.alt || input.meta) return null;
    const vertical = input.mode === 'vertical';
    const plus = vertical ? 'ArrowRight' : 'ArrowUp';
    const minus = vertical ? 'ArrowLeft' : 'ArrowDown';
    const step = input.shift ? KEY_STEP_SHIFT : KEY_STEP;
    if (input.key === plus) return step;
    if (input.key === minus) return -step;
    return null;
}

// 読書点がマーカーの外（設定のスライダー）で変わったとき、main.ts から呼ばれる（settings の onReadingAnchorChange）。
// マーカーを置き直し、背景を追従させ（合成 scroll）、結ぶ線を出す。線は最後の変化から ADJUST_LINE_MS で消す。
// showAnchorChange(): void
export function showAnchorChange(): void {
    if (!_marker || !_container) return;
    _positionMarker();
    _container.dispatchEvent(new Event('scroll'));
    _marker.classList.add('is-adjusting');
    window.clearTimeout(_adjustTimer);
    const marker = _marker;
    _adjustTimer = window.setTimeout(() => { marker.classList.remove('is-adjusting'); }, ADJUST_LINE_MS);
}

// 読み始め側の三角でのキー：resolveAnchorKey が受けたキーだけ preventDefault して、読書点を動かす。
// 開幕・鑑賞モードの間は三角が見えない（CSS が visibility: hidden）のでフォーカスは来ないが、念のため受けない。
// _onCapKeyDown(e: KeyboardEvent): void
function _onCapKeyDown(e: KeyboardEvent): void {
    const root = document.documentElement.classList;
    if (root.contains('at-opening') || root.contains('is-immersive')) return;
    const delta = resolveAnchorKey({ key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey, meta: e.metaKey, mode: axis.getMode() });
    if (delta === null) return;
    e.preventDefault();
    settings.setReadingAnchor(settings.getReadingAnchor() + delta);
    _positionMarker();
    _container?.dispatchEvent(new Event('scroll'));
    _announce(delta > 0 ? '読書点を読み始め側へ動かしました' : '読書点を読み終わり側へ動かしました');
}

// 見えない知らせ（#reading-anchor-status）に書き、ANNOUNCE_MS で消す。
// _announce(text: string): void
function _announce(text: string): void {
    if (!_status) return;
    _status.textContent = text;
    window.clearTimeout(_announceTimer);
    const status = _status;
    _announceTimer = window.setTimeout(() => { status.textContent = ''; }, ANNOUNCE_MS);
}

// <html> の class が変わったとき（開幕・鑑賞モードの出入り）と、隠れている最中の三角にフォーカスが来たとき
// （消えるフェードの間）：見えなくなった三角にフォーカスがあれば移す。
// 開幕へ戻ったら「読み進める」（開幕で目の前にある部品。opening.ts の #opening-start）、鑑賞モードなら本文へ。
// _onRootClass(): void
function _onRootClass(): void {
    if (!_topCap || document.activeElement !== _topCap) return;
    const root = document.documentElement.classList;
    if (root.contains('at-opening')) {
        const start = document.getElementById('opening-start');
        if (start) { start.focus({ preventScroll: true }); return; }
        if (!focusBody()) _topCap.blur();
    } else if (root.contains('is-immersive')) {
        if (!focusBody()) _topCap.blur();
    }
}

// まだ見ていなければ初回ガイドを開く。開いたら true、既に見ていて何もしなければ false。
// **フラグは開いた瞬間に立てる**（閉じた時ではない。即座に閉じた読者を毎回呼び止めないため）。
// init() から分離してあるのは、初回の読み方ダイアログ（firstrun.ts）を先に出し、**書字方向が確定してから**
// このガイドを開くため（図解の三角の向き・帯の縦横を CSS の html[data-writing-mode] が解決するので、
// 未確定のまま開くと選ばれる前の方向で描かれる）。順序を決めるのは main.ts。
// 器が無い・モーダルにできない環境では開かず、フラグも立てない（false を返す）。
// openIfFirstVisit(): boolean
export function openIfFirstVisit(): boolean {
    if (!_popup || !_el) return false;
    if (localStorage.getItem(KEY_TUTORIAL_SEEN) !== null) return false;
    open();
    localStorage.setItem(KEY_TUTORIAL_SEEN, '1');
    return true;
}

// ガイドを開く（初回自動・再表示とも）。先頭ステップから表示し、表示後に全ステップ最大高を測って固定する。
// opts.opener は閉じたときにフォーカスを戻す先（省くとブラウザの既定＝開く直前のフォーカス先）。
// open(opts?: { opener?: HTMLElement | null }): void
export function open(opts: { opener?: HTMLElement | null } = {}): void {
    if (!_popup || !_el) return;
    _opener = opts.opener ?? null;
    _step = 0;
    _cardMinH = 0;
    _headMinH = 0;
    _update();
    if (!_popup.open) _popup.showModal();
    _measureMax();   // 表示（レイアウト確定）後でないと offsetHeight が測れない
    // 中身がカードに収まらない画面（スマホ横向き・文字を大きくした環境）では、「次へ」へのフォーカスでカードの中が
    // 末尾まで送られる。見出しから読めるように頭へ戻す（フォーカスは「次へ」のまま）。
    _popup.scrollTop = 0;
}

// マーカーを現在の #main-container 矩形・読書点に合わせて配置し直す。書字方向のライブ切替でレイアウトが
// 変わったとき main.ts が呼ぶ（resize と同じ再配置だが、属性切替では resize が発火しないため明示トリガーが要る）。
// reposition(): void
export function reposition(): void {
    _positionMarker();
}

// 現在の読書点（settings 所有の %）に合わせてマーカーを #main-container 基準の px で配置する。
// _positionMarker(): void
function _positionMarker(): void {
    if (!_marker || !_container) return;
    _layoutMarkerAt(_container.getBoundingClientRect(), settings.getReadingAnchor());
}

// 進行軸上の % からマーカーを #main-container 基準の px で配置する（settings を読まない＝ドラッグ中のライブ更新でも使う）。
// 進行軸の位置（縦書き=left／横書き=top）＝読書点、直交軸の span（縦書き=top/height／横書き=left/width）＝本文表示エリア端いっぱい。
// 形状（縦線/横線・三角の向き）は CSS（html[data-writing-mode]）が解決する。
// _layoutMarkerAt(rect: DOMRect, pct: number): void
function _layoutMarkerAt(rect: DOMRect, pct: number): void {
    if (!_marker) return;
    const anchor = axis.getAnchorPx(rect, pct / 100);
    if (axis.isReverse()) {
        _marker.style.left = `${anchor}px`;
        _marker.style.top = `${rect.top}px`;
        _marker.style.width = '';
        _marker.style.height = `${rect.height}px`;
    } else {
        _marker.style.top = `${anchor}px`;
        _marker.style.left = `${rect.left}px`;
        _marker.style.height = '';
        _marker.style.width = `${rect.width}px`;
    }
}

// ポインタの進行軸座標を #main-container 基準の読書点 %（読み始め端基準）へ変換する。axis.getAnchorPx と表裏：
// % が大きいほど読み始め端（縦書き=右／横書き=上）寄り。縦書きは左端から、横書きは下端からの割合で測る。
// 0〜100 にクランプ。進行軸ビューポート長が 0（縮退）なら null。
// _pointerToPct(e: PointerEvent, rect: DOMRect): number | null
function _pointerToPct(e: PointerEvent, rect: DOMRect): number | null {
    if (axis.isReverse()) {
        if (rect.width <= 0) return null;
        return Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
    }
    if (rect.height <= 0) return null;
    return Math.min(100, Math.max(0, ((rect.bottom - e.clientY) / rect.height) * 100));
}

// ドラッグ開始。掴んだ三角形(e.currentTarget)にポインタをキャプチャして move/up を受け続ける。
// 縦線をドラッグ中のみ表示するため #reading-anchor に .dragging を付与する。
function _onPointerDown(e: PointerEvent): void {
    if (!_marker) return;
    const grip = e.currentTarget as HTMLElement;
    _activeGrip = grip;
    _dragging = true;
    _marker.classList.add('dragging');
    grip.setPointerCapture(e.pointerId);
    grip.addEventListener('pointermove', _onPointerMove);
    grip.addEventListener('pointerup', _onPointerUp);
    grip.addEventListener('pointercancel', _onPointerUp);
    e.preventDefault();
}

// ドラッグ中：ポインタの進行軸座標から #main-container 基準の % を算出し、CSS 変数・マーカー位置をライブ更新する。
// bg.ts を即追従させるため #main-container に合成 scroll を dispatch する。
function _onPointerMove(e: PointerEvent): void {
    if (!_dragging || !_container || !_marker) return;
    const rect = _container.getBoundingClientRect();
    const pct = _pointerToPct(e, rect);
    if (pct === null) return;
    document.documentElement.style.setProperty('--reading-anchor', `${pct}%`);
    _layoutMarkerAt(rect, pct);
    _container.dispatchEvent(new Event('scroll'));
}

// ドロップ：最終 % を settings に永続化する（CSS 変数反映も settings 側で行う）。
// .dragging を外して縦線を非表示に戻し、掴んでいた三角形のリスナ／キャプチャを解放する。
function _onPointerUp(e: PointerEvent): void {
    if (!_dragging || !_container || !_marker) return;
    _dragging = false;
    _marker.classList.remove('dragging');
    const rect = _container.getBoundingClientRect();
    const pct = _pointerToPct(e, rect) ?? settings.getReadingAnchor();
    settings.setReadingAnchor(pct);
    _positionMarker();
    const grip = _activeGrip;
    if (grip) {
        grip.removeEventListener('pointermove', _onPointerMove);
        grip.removeEventListener('pointerup', _onPointerUp);
        grip.removeEventListener('pointercancel', _onPointerUp);
        try { grip.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    }
    _activeGrip = null;
}

// #tutorial-popup（<dialog>＝カード）に閉じる・戻る/次へ・ドット・立ち絵を一度だけ生成し、可変部分の参照を保持する。
// クリックと close のハンドラもここで一度だけ登録する（以後 innerHTML は作り直さない）。
// _buildShell(): void
function _buildShell(): void {
    // モーダルにできない環境（器が <dialog> でない・showModal() が無い）では組み立てない＝器が無いのと同じ扱い
    const el = document.getElementById('tutorial-popup');
    _popup = el instanceof HTMLDialogElement && typeof el.showModal === 'function' ? el : null;
    _el = null;
    if (!_popup) return;

    const dots = '<span class="dot"></span>'.repeat(STEPS.length);

    _popup.innerHTML =
        '<button type="button" class="tutorial-close" aria-label="閉じる">×</button>' +
        '<div class="tutorial-head">' +
            '<span class="tutorial-badge"></span>' +
            // 器（templates/reader.html）が aria-labelledby でこの id を参照する
            '<h2 class="tutorial-title" id="tutorial-title"></h2>' +
            '<p class="tutorial-text"></p>' +
        '</div>' +
        '<div class="tutorial-media">' +
            '<div class="tutorial-figslot"></div>' +
            '<figure class="tutorial-guide tutorial-guide--foll" aria-hidden="true"></figure>' +
            '<figure class="tutorial-guide tutorial-guide--rikka" aria-hidden="true"></figure>' +
        '</div>' +
        '<footer class="tutorial-foot">' +
            '<div class="tutorial-nav">' +
                '<button type="button" class="tutorial-prev">もどる</button>' +
                '<div class="tutorial-dots">' + dots + '</div>' +
                // 開いたときのフォーカスは「次へ」（showModal() が autofocus の要素へ入れる。無ければ先頭の × に入る）
                '<button type="button" class="tutorial-next" autofocus>次へ</button>' +
            '</div>' +
        '</footer>';

    // 立ち絵の背景は public 参照を JS で注入する（CSS にビルド依存の絶対パスを埋め込まない）。
    const foll = _popup.querySelector<HTMLElement>('.tutorial-guide--foll');
    const rikka = _popup.querySelector<HTMLElement>('.tutorial-guide--rikka');
    if (foll) foll.style.backgroundImage = `url("${IMG_BASE}tutorial-guide-foll.avif")`;
    if (rikka) rikka.style.backgroundImage = `url("${IMG_BASE}tutorial-guide-rikka.avif")`;

    _el = {
        head: required(_popup.querySelector<HTMLElement>('.tutorial-head'), '.tutorial-head'),
        badge: required(_popup.querySelector<HTMLElement>('.tutorial-badge'), '.tutorial-badge'),
        title: required(_popup.querySelector<HTMLElement>('.tutorial-title'), '.tutorial-title'),
        text: required(_popup.querySelector<HTMLElement>('.tutorial-text'), '.tutorial-text'),
        figslot: required(_popup.querySelector<HTMLElement>('.tutorial-figslot'), '.tutorial-figslot'),
        prev: required(_popup.querySelector<HTMLElement>('.tutorial-prev'), '.tutorial-prev'),
        next: required(_popup.querySelector<HTMLElement>('.tutorial-next'), '.tutorial-next'),
        dots: Array.from(_popup.querySelectorAll<HTMLElement>('.tutorial-dots .dot')),
    };

    _popup.addEventListener('click', _onPopupClick);
    // 閉じたら（ボタン・背景・Esc のどれでも）、渡された戻り先へフォーカスを戻す。渡されていなければブラウザに任せる
    _popup.addEventListener('close', () => {
        const opener = _opener;
        _opener = null;
        if (opener?.isConnected) opener.focus();
    });
    // ウィンドウ幅が変わると本文の折返し行数＝最大高が変わる。開いている間だけ測り直す（間引き）。
    window.addEventListener('resize', () => {
        window.clearTimeout(_resizeTimer);
        _resizeTimer = window.setTimeout(() => { if (_popup?.open) _measureMax(); }, 150);
    });
}

// CSS 図解の HTML を組み立てる。向き（縦/横）は CSS が html[data-writing-mode] で解決する。
// _figureHTML(kind: FigureKind): string
function _figureHTML(kind: FigureKind): string {
    if (kind === 'anchor' || kind === 'drag') {
        // fig-line=読書点の線（緑）、fig-arrow=動かす方向（中立色）で概念を色分けする
        return (
            '<div class="fig fig-anchor' + (kind === 'drag' ? ' is-drag' : '') + '" aria-hidden="true">' +
                '<div class="fig-band">' +
                    '<span class="fig-line"></span>' +
                    '<span class="fig-cap fig-cap--start"></span>' +
                    '<span class="fig-cap fig-cap--end"></span>' +
                    (kind === 'drag' ? '<span class="fig-arrow"></span>' : '') +
                '</div>' +
            '</div>'
        );
    }
    // kind === 'menu'：実在するメニュー項目を並べ、本文で触れる「栞を追加 / キャラクター紹介 / 設定」を強調する
    const items = ['目次へもどる', '栞を追加', 'チュートリアル', '人物', '設定', '共有'];
    const hi: Record<string, boolean> = { '栞を追加': true, '人物': true, '設定': true };
    const lis = items.map((t) => '<li class="' + (hi[t] ? 'is-hi' : '') + '">' + t + '</li>').join('');
    return (
        '<div class="fig fig-menu" aria-hidden="true">' +
            '<div class="fig-menu-panel"><ul>' + lis + '</ul></div>' +
            '<div class="fig-fab">☰</div>' +
        '</div>'
    );
}

// 現ステップ(_step)の中身だけを差し替える（枠・ボタン・立ち絵の位置は据え置き）。
// _update(): void
function _update(): void {
    if (!_el || !_popup) return;
    const s = required(STEPS[_step], 'チュートリアルの手順');
    const last = _step === STEPS.length - 1;
    _el.badge.textContent = s.badge;
    _el.title.textContent = s.title;
    _el.text.innerHTML = s.body;
    _el.figslot.innerHTML = s.figure ? '<div class="tutorial-figure">' + _figureHTML(s.figure) + '</div>' : '';
    _el.prev.style.visibility = _step > 0 ? 'visible' : 'hidden';   // 位置は保ったまま隠す
    _el.next.textContent = last ? 'はじめる' : '次へ';
    _el.dots.forEach((d, i) => d.classList.toggle('is-on', i === _step));
    _popup.style.minHeight = _cardMinH ? `${_cardMinH}px` : '';
    _el.head.style.minHeight = _headMinH ? `${_headMinH}px` : '';   // 見出し帯を固定→メディア帯（絵）の位置を全ステップで揃える
}

// 見出し帯・カードの最大高を測って固定する（2パス: head 確定後に card を測る）。表示中でないと測れない。
// _measureMax(): void
function _measureMax(): void {
    if (!_el || !_popup?.open) return;
    const saved = _step;
    // パス1: 見出し帯の最大高を測る（両方解除して自然高で）
    _cardMinH = 0; _headMinH = 0;
    let maxHead = 0;
    for (let i = 0; i < STEPS.length; i++) { _step = i; _update(); maxHead = Math.max(maxHead, _el.head.offsetHeight); }
    _headMinH = maxHead;
    // パス2: 見出し帯を固定した状態でカードの最大高を測る（head 確定後でないと media 高がズレる）
    _cardMinH = 0;
    let maxCard = 0;
    for (let i = 0; i < STEPS.length; i++) { _step = i; _update(); maxCard = Math.max(maxCard, _popup.offsetHeight); }
    // 短い viewport では固定高を可視領域に頭打ちする（強制 min-height がビューポートを超えると footer/× が画面外に出るため。
    // 超過分は CSS の max-height + overflow-y:auto でカード内スクロールに回る）。
    const avail = window.innerHeight - OVERLAY_PAD * 2;
    _cardMinH = Math.min(maxCard, avail);
    _step = saved;
    _update();   // 両方 min-height 適用済みで元のステップに戻す
}

// #tutorial-popup のクリックを振り分ける（カード地＝次へ、背景・×＝閉じる、戻る/次へ＝前後）。
// 立ち絵は pointer-events:none なので「次へ」を妨げない。
// 背景（::backdrop）を押したクリックも、カード自身の余白を押したクリックも、対象は dialog 自身。座標が器の矩形の
// 外なら背景（ui/sheet.ts と同じ判定）。
// _onPopupClick(e: MouseEvent): void
function _onPopupClick(e: MouseEvent): void {
    const t = e.target as HTMLElement | null;
    if (!t || !_popup) return;
    if (t === _popup) {
        const r = _popup.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) { _close(); return; }
    }
    if (t.closest('.tutorial-close')) { _close(); return; }
    if (t.closest('.tutorial-prev')) { _prev(); return; }
    if (t.closest('.tutorial-next')) { _next(); return; }
    _next();   // カード地クリックで次へ／最後で閉じる
}

// 次のステップへ進む。最後のステップを越えたら閉じる。
// _next(): void
function _next(): void {
    _step++;
    if (_step >= STEPS.length) { _close(); return; }
    _update();
}

// 前のステップへ戻る（先頭では何もしない）。
// _prev(): void
function _prev(): void {
    if (_step > 0) { _step--; _update(); }
}

// ガイドを閉じる。Esc はブラウザが閉じる（ここを通らない）。
// _close(): void
function _close(): void {
    if (_popup?.open) _popup.close();
}
