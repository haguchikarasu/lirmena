/*
 * nav.ts
 * 責務: 本文ページ／巻末あとがきページの末尾のリンク（進行 #btn-next、巻末あとがき導線 #btn-afterword。どちらも <a>）の
 *       行き先（href）・ラベルの更新とクリックの扱い、戻る遷移 goPrev()（開幕アフォーダンスの「もどる」から呼ばれる）、
 *       sec 末尾（またはあとがき末尾）到達の検知と読了記録。
 * export: init(opts?: NavOptions), initAfterword(vol), update(), updateAfterword(), goPrev(), arm(), resetReadDetection()
 *         type NavOptions = { onReadRecorded?: () => void }
 * 依存: axis.ts / state.ts / bookmark.ts / transition.ts / body-focus.ts（見えなくなった末尾のボタンのフォーカスを本文へ移す）
 *
 * ── 末尾のボタンの Tab 停止（両モード共通・要件 08） ─────────────────
 *   #btn-container-end の中のリンク・ボタン（次へ・あとがき・感想窓口）は、画面（#main-container の表示範囲）に
 *   入っているあいだだけ Tab で止まる（出ているあいだは tabindex="-1"）。Tab では本文を動かさない＝末尾のボタンへは
 *   End などのスクロールのキーで末尾へ行ってから Tab で入る。画面から出た時点でフォーカスがそこにあれば本文へ移す。
 *   見張りは IntersectionObserver 1 つ（_wireEndFocus）。感想窓口の器（#btn-share-group）の hidden は feedback.ts が外すが、
 *   交差の変化として拾うので feedback を import しない。
 *
 * ── 本文モード（init / update / goPrev） ──────────────────────────
 *   進行 #btn-next（読み終わり端）:
 *     - state.getNextUrl() があれば「次へ」ラベル。href はその URL。ふつうのクリック・Enter は transition.leave で移る
 *     - null（次 ep が無い・未公開）なら「目次へもどる」ラベル。href は目次。リンクのまま移る＝フェードなし（要件 06-1）
 *     - Ctrl・中クリックなどは何もせずブラウザに任せる（新しいタブで開く。約束は transition.ts 冒頭）
 *   巻末あとがきボタン #btn-afterword（次へボタンの直後・巻末公開 sec でのみ表示）:
 *     - state.getAfterwordUrlIfEndOfVolume() が非 null なら hidden を外し、「第◯巻あとがき」ラベルで
 *       transition.leave で当 vol のあとがきページへ遷移。次へボタンを優先（読み進め動作を最優先＝要件）。
 *   戻る goPrev()（端の戻るボタンは廃止・開幕アフォーダンスの「もどる」から呼ばれる）:
 *     - state.getPrevUrl()（前 sec 本文／当 ep 先頭 sec は当 ep タイトル）へ transition.leave
 *     - 前 sec 本文へ戻るときは pendingScrollEnd を遷移前に書く（本文末着地）
 *   読了記録:
 *     - #main-container のスクロールで本文末（末尾余白の手前）到達を検知し bookmark.recordRead を1回だけ呼ぶ
 *     - 記録した直後に opts.onReadRecorded を呼ぶ。**stage が上がりうる唯一の瞬間**で、main がそこで
 *       目次向けキャッシュを更新する。nav 自身は volumes を import しない＝注入で疎結合
 *
 * ── あとがきモード（initAfterword / updateAfterword / goPrev） ────────
 *   進行 #btn-next:
 *     - state.getAfterwordNextUrl() があれば「次へ」ラベルで transition.leave 遷移（次巻タイトルページ）
 *     - null（最終 vol あとがき or 次巻未公開）なら「目次へもどる」ラベル、押下で目次へ即遷移
 *   あとがきボタン #btn-afterword: あとがきページからさらにあとがきに行く導線は無い＝常に hidden
 *   戻る goPrev():
 *     - state.getAfterwordPrevAddress()（自 vol の巻末公開 sec）へ pendingScrollEnd を書いて transition.leave
 *     - 前 sec が取れない（vol に公開 sec 無し等）は目次へフォールバック
 *   読了記録:
 *     - あとがき末尾到達で bookmark.recordReadAfterword(vol) を1回だけ呼ぶ
 *
 * ★ 読了検知は arm() で有効化されるまで no-op。main.ts が初期スクロール復元完了後に arm() する
 *   （復元スクロールでの誤読了を防ぐ）。
 */

import * as axis from './axis';
import * as state from './state';
import * as bookmark from './bookmark';
import * as transition from './transition';
import { focusBody } from './body-focus';
import { required } from './core/required';

let _btnNext!: HTMLAnchorElement;
let _btnAfterword: HTMLAnchorElement | null = null;
let _mode: 'sec' | 'afterword' = 'sec';
let _afterwordVol = 0;

// 末尾ボタンのラベル（縦横とも日本語）。
const BTN_NEXT_NEXT_TEXT = '次へ';
const BTN_NEXT_INDEX_TEXT = '目次へもどる';

// あとがきボタンのラベル。vol 番号は全角（縦書きモードでは #btn-afterword に writing-mode:vertical-rl が
// 効くため、半角数字だと1文字ずつ横に倒れる。全角なら1マス1字で縦に立つ）。
// 他 UI（opening.ts の開幕ラベル・index.ts の目次チップ・feedback.ts の X ポスト）は横書き文脈なので
// 半角のまま。あとがきボタンだけ縦書きに晒されるため、ここでのみ全角化する。
function afterwordLabel(vol: number): string {
    const zenkakuVol = String(vol).replace(/[0-9]/g, (d) =>
        String.fromCharCode(d.charCodeAt(0) + 0xFEE0),
    );
    return `第${zenkakuVol}巻あとがき`;
}

// sec 末尾到達判定のしきい値（px）。スクロール端のサブピクセル誤差を吸収する。
const END_EPSILON = 4;

// 末尾のボタンの Tab 停止を切り替える見張り（_wireEndFocus。init し直したら前の見張りを止める）
let _endObservers: (IntersectionObserver | MutationObserver)[] = [];
// 末尾の導線のうち、Tab で止まりうる部品（リンクは href の有無にかかわらず含める：#btn-next の href は init の後に入る）
const END_FOCUSABLE = 'a, button';
// 末尾の器（#btn-container-end）を見張る刻み（交差の割合 5% ごと）。WebKit で末尾のボタンの出入りを拾うため（_wireEndFocus）
const END_THRESHOLDS = Array.from({ length: 21 }, (_, i) => i / 20);

// 当ページの読了を記録済みかのガード（多重記録防止）
let _readRecorded = false;

// 読了検知の有効化ガード。初期スクロール復元でのプログラム的スクロールでの誤読了を防ぐため、
// main.ts が復元スクロール発火後に arm() するまで _onScroll は no-op。
let _readDetectionArmed = false;

// 本文モードで初期化。DOM 取得・クリック／スクロールリスナ登録。
// init(): void
// 読了を記録した直後に呼ばれるフック。main が注入する。
// 読了の瞬間は**物語進行段階（stage）が上がりうる唯一の瞬間**なので、ここで目次向けのキャッシュ
// （lirmena.storyStage）を更新しないと、次に目次を開いたときに 1 段古い表紙・
// キーカラーが一瞬見える。nav 自身が volumes を呼ぶと依存辺が増えるので注入で返す
// （architecture.md「依存グラフに現れない結線」の onWritingModeChange などと同じ流儀）。
export type NavOptions = { onReadRecorded?: () => void };

let _onReadRecorded: (() => void) | null = null;

export function init(opts: NavOptions = {}): void {
    _onReadRecorded = opts.onReadRecorded ?? null;
    _mode = 'sec';
    _btnNext = required(document.querySelector<HTMLAnchorElement>('#btn-next'), '#btn-next');
    _btnAfterword = document.querySelector<HTMLAnchorElement>('#btn-afterword');

    _wireLeave(_btnNext, state.getNextUrl);
    if (_btnAfterword) _wireLeave(_btnAfterword, state.getAfterwordUrlIfEndOfVolume);

    _wireScroll();
    _wireEndFocus();
}

// あとがきモードで初期化。afterword モード時の click ハンドラを設定する。
// initAfterword(vol: number): void
export function initAfterword(vol: number): void {
    _mode = 'afterword';
    _afterwordVol = vol;
    _btnNext = required(document.querySelector<HTMLAnchorElement>('#btn-next'), '#btn-next');
    _btnAfterword = document.querySelector<HTMLAnchorElement>('#btn-afterword');

    _wireLeave(_btnNext, state.getAfterwordNextUrl);

    // あとがきページからさらにあとがきに行く導線は無い＝常に hidden で維持
    if (_btnAfterword) _btnAfterword.hidden = true;

    _wireScroll();
    _wireEndFocus();
}

// リンクのふつうのクリック（と Enter）を、離脱フェードつきの遷移に差し替える。
// 行き先が無い（getUrl が null＝「目次へもどる」のとき・あとがきボタンが出ていないとき）と、ふつうでないクリック
// （Ctrl・中クリックなど）は何もしない＝リンクの href のままブラウザが移る／新しいタブで開く。
// _wireLeave(a: HTMLAnchorElement, getUrl: () => string | null): void
function _wireLeave(a: HTMLAnchorElement, getUrl: () => string | null): void {
    a.addEventListener('click', (e) => {
        const url = getUrl();
        if (url === null || !transition.isPlainClick(e)) return;
        e.preventDefault();
        transition.leave(url);
    });
}

// 末尾のボタン（#btn-container-end の中のリンク・ボタン）を、画面（#main-container の表示範囲）に入っているあいだだけ
// Tab で止まるようにする（要件 08「Tab で止まるのは、いま画面に見えている部品だけ」）。init / initAfterword が呼ぶ。
//   - 入ったら tabindex を外す（リンクとボタンの既定に戻る）、出たら tabindex="-1"
//   - 出た時点でフォーカスがそこにあれば本文へ移す（見えなくなった部品にフォーカスを残さない。body-focus.ts）
//   - 見張るのは IntersectionObserver 1 つ（root は #main-container。対象は末尾のボタンと器 #btn-container-end）。通知が来たら
//     全ボタンを矩形で決め直す（WebKit の報告の誤りを避けるため。下の sync の注記）。末尾のボタンが後から足されたとき・
//     hidden の付け外し（あとがき・感想窓口）は MutationObserver で拾って決め直す
//   - 最初は止まらない（tabindex="-1"）で始め、交差の通知で外す（本文の頭で開いた直後に末尾へ Tab が飛ばないように）
// IntersectionObserver が無い環境では何もしない（ボタンはいつも Tab で止まる＝以前の動き）。
// _wireEndFocus(): void
function _wireEndFocus(): void {
    for (const o of _endObservers) o.disconnect();
    _endObservers = [];
    const end = document.getElementById('btn-container-end');
    const container = document.getElementById('main-container');
    if (!end || !container || typeof IntersectionObserver !== 'function') return;
    const watched = new Set<HTMLElement>();
    // 画面に入っているかは、通知の値（isIntersecting）ではなく、その時点の矩形で決め直す。WebKit は縦書きの器の中の
    // 横書きの flex の子（末尾のボタン）を「交差 0」と報告し、入っても通知が来ない（2026-12-01 に Playwright の WebKit で
    // 確かめた。器の #btn-container-end は正しく報告される）。そこで器も END_THRESHOLDS の刻みで見張り、通知のたびに
    // 全ボタンの矩形を測る（WebKit ではこの刻みの粗さで切り替わる。ほかのブラウザはボタン自身の通知で切り替わる）
    const sync = (): void => {
        const c = container.getBoundingClientRect();
        for (const el of watched) {
            if (!el.isConnected) { watched.delete(el); continue; }
            const r = el.getBoundingClientRect();
            const inView = r.width > 0 && r.height > 0
                && r.right > c.left && r.left < c.right && r.bottom > c.top && r.top < c.bottom;
            if (inView) {
                el.removeAttribute('tabindex');
            } else {
                el.tabIndex = -1;
                if (document.activeElement === el && !focusBody()) el.blur();
            }
        }
    };
    const io = new IntersectionObserver(sync, { root: container, threshold: END_THRESHOLDS });
    io.observe(end);
    const watch = (): void => {
        for (const el of end.querySelectorAll<HTMLElement>(END_FOCUSABLE)) {
            if (watched.has(el)) continue;
            watched.add(el);
            el.tabIndex = -1;
            io.observe(el);
        }
        sync();
    };
    // 末尾のボタンが後から足されたとき・hidden が変わったとき（あとがき・感想窓口）も決め直す
    const mo = new MutationObserver(watch);
    _endObservers = [io, mo];
    watch();
    mo.observe(end, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
}

// scroll リスナの共通結線。init / initAfterword の両方で1度だけ呼ぶ。
function _wireScroll(): void {
    const container = document.querySelector<HTMLElement>('#main-container');
    if (container) {
        container.addEventListener('scroll', () => { _onScroll(container); }, { passive: true });
    }
}

// 本文末（末尾の恒久余白の手前）への到達を検知し、初回だけ読了として記録する。
// arm() 前（初期スクロール復元中）は no-op。あとがきモードでは recordReadAfterword を呼ぶ。
// _onScroll(container: HTMLElement): void
function _onScroll(container: HTMLElement): void {
    if (!_readDetectionArmed) return;
    if (_readRecorded) return;
    const range = axis.getProgressRange(container);
    if (range <= 1) return; // スクロール不能（極端に短い）は対象外
    const textEnd = range - axis.getClientSize(container);
    if (axis.getProgress(container) >= textEnd - END_EPSILON) {
        _readRecorded = true;
        if (_mode === 'afterword') {
            // あとがきキー vol[XX]-af は stage 判定に影響しない（要件 06-5）ので通知しない
            bookmark.recordReadAfterword(_afterwordVol);
        } else {
            const { ep, sec } = state.getCurrent();
            bookmark.recordRead(ep, sec);
            _onReadRecorded?.();
        }
    }
}

// 末尾のリンク（本文モード）の行き先とラベルを現在位置に応じて更新する。main.ts が初期描画後に呼ぶ。
// あとがきボタンの表示制御も併せて行う（巻末公開 sec のときのみ表示）。
// update(): void
export function update(): void {
    if (_mode !== 'sec') return;
    _setNext(state.getNextUrl());

    // 巻末公開 sec かつ afterword.published=true のときのみ #btn-afterword を出す
    if (_btnAfterword) {
        const afterwordUrl = state.getAfterwordUrlIfEndOfVolume();
        const vol = state.getCurrentVolume();
        if (afterwordUrl !== null && vol) {
            _btnAfterword.textContent = afterwordLabel(vol.volume);
            _btnAfterword.classList.add('is-text-label');
            transition.setLinkUrl(_btnAfterword, afterwordUrl);
            _btnAfterword.hidden = false;
        } else {
            transition.setLinkUrl(_btnAfterword, null);
            _btnAfterword.hidden = true;
        }
    }
}

// あとがきモード用の次ボタン更新。次巻タイトルページ／目次のラベルを差し替える。
// updateAfterword(): void
export function updateAfterword(): void {
    if (_mode !== 'afterword') return;
    _setNext(state.getAfterwordNextUrl());
    if (_btnAfterword) _btnAfterword.hidden = true;
}

// 進行のリンクに行き先とラベルを入れる。次が無ければ「目次へもどる」で、行き先は目次。
// 名前は見えている文字がそのまま付く（aria-label を重ねない）。
// _setNext(next: string | null): void
function _setNext(next: string | null): void {
    _btnNext.classList.add('is-text-label');
    _btnNext.textContent = next === null ? BTN_NEXT_INDEX_TEXT : BTN_NEXT_NEXT_TEXT;
    transition.setLinkUrl(_btnNext, next ?? state.indexUrl());
}

// 読了検知を有効化する。main.ts が初期スクロール復元のプログラム的スクロール発火後に呼ぶ。
// arm(): void
export function arm(): void {
    _readDetectionArmed = true;
}

// 読了検知をやり直せるようにする。main.ts が bfcache からの復帰で呼ぶ。保留中に末尾へ達したページは
// 「記録済み」になっているが実際には記録されていないので、記録が始まった後のスクロールで読破を付けるため（recordRead は冪等）。
// resetReadDetection(): void
export function resetReadDetection(): void {
    _readRecorded = false;
}

// 戻る遷移を実行する（開幕アフォーダンス「もどる」＝ opening.ts から呼ばれる）。
// 本文モード：前 sec 本文 or 当 ep タイトルへ。前 sec は本文末着地。
// あとがきモード：自 vol の巻末公開 sec 本文へ。本文末着地。無ければ目次へフォールバック。
// goPrev(): void
export function goPrev(): void {
    if (_mode === 'afterword') {
        const prev = state.getAfterwordPrevAddress();
        if (prev === null) {
            location.href = state.indexUrl();
            return;
        }
        bookmark.writePendingScrollEnd(prev.ep, prev.sec);
        transition.leave(state.getBodyUrl(prev.ep, prev.sec));
        return;
    }
    const url = state.getPrevUrl();
    if (url === null) return;
    const prev = state.getPrevAddress();
    if (prev) bookmark.writePendingScrollEnd(prev.ep, prev.sec);
    transition.leave(url);
}
