/*
 * ui/share.ts
 * 責務: 共有シート（#share-popup）の結線。markup は差し込みの断片 templates/parts/share.html が持ち、
 *       ここは「リンクをコピー／X でポスト／LINE でシェア」の 3 つだけを結ぶ（開閉・背景・閉じるボタン・Escape は ui/sheet）。
 * export: init(): void / open(opener?: HTMLElement | null): void / close(): void / isOpen(): boolean
 * 依存: ui/sheet。DOM（#share-popup と断片の data-share 属性、知らせの #share-status・#share-toast）。
 *       ui 層＝reader 層を import しない。呼び出し元：menu.ts（本文の FAB）、index.ts（目次の FAB）。
 *
 * 共有 URL は ?dev 等のクエリを落として自ページの正規 URL を出す（dev フラグを読者に渡さないため）。
 * X と LINE は、押したらまずポップアップを閉じてから動作する（別タブが開いても戻ったときに残らない）。
 *
 * リンクをコピーは結果を知らせる（2026-11-30〜。それまでは成功も失敗も何も出なかった）：
 *   成功 … シートを閉じ、ページの下の #share-toast に「リンクをコピーしました」を TOAST_MS だけ出す。
 *          文字を入れるのはシートの close イベントの中＝フォーカスが開いたボタンへ戻った後
 *          （フォーカスの移動と同時に入れると、読み上げが打ち消されることがある）。
 *   失敗 … シートは開いたまま、中の #share-status に「コピーできませんでした」を出す（シートを閉じるまで残す。
 *          もう一度押してやり直せる）。navigator.clipboard が無い（https でない）ときもここに来る。
 *   どちらの要素も role="status" で、表示と読み上げを 1 つの要素が兼ねる。
 *   同じ文言を続けて出すときは末尾に改行しない空白を足す（VoiceOver は直前と同じ文言を読まない。空白は読まれない）。
 */

import * as sheet from './sheet';

const MSG_COPIED = 'リンクをコピーしました';
const MSG_FAILED = 'コピーできませんでした';
// 成功の知らせを出しておく時間（ms）
const TOAST_MS = 2500;

let _popup: HTMLDialogElement | null = null;
let _lastSaid = '';

// _say(el: HTMLElement, msg: string): void
// 読み上げ領域に文言を入れる。直前と同じ文言なら末尾に U+00A0 を足す。
function _say(el: HTMLElement, msg: string): void {
    const text = msg === _lastSaid ? msg + '\u00A0' : msg;
    _lastSaid = text;
    el.textContent = text;
}

// #share-popup の断片に結線する。器が無いページでは何もしない。
// init(): void
export function init(): void {
    const el = document.getElementById('share-popup');
    _popup = el instanceof HTMLDialogElement ? el : null;
    if (!_popup) return;
    const popup = _popup;
    sheet.init(popup);

    const status = document.getElementById('share-status');
    const toast = document.getElementById('share-toast');
    let toastTimer = 0;
    let toastOnClose = false;

    const showToast = (msg: string): void => {
        if (!toast) return;
        clearTimeout(toastTimer);
        _say(toast, msg);
        toast.classList.add('is-on');
        toastTimer = window.setTimeout(() => {
            toast.classList.remove('is-on');
            toast.textContent = '';   // 古い「コピーしました」を読み上げソフトの巡回に残さない
        }, TOAST_MS);
    };

    // sheet.init の close リスナ（フォーカスを戻す）より後に登録しているので、ここではフォーカスはもう戻っている
    popup.addEventListener('close', () => {
        if (status) status.textContent = '';
        if (toastOnClose) showToast(MSG_COPIED);
        toastOnClose = false;
    });

    const shareUrl = (): string => location.origin + location.pathname;

    const copy = async (): Promise<void> => {
        let ok = true;
        try { await navigator.clipboard.writeText(shareUrl()); } catch { ok = false; }
        // 書き込みを待つ間に読者がシートを閉じていたら、成功も失敗もページの下に出す
        if (!isOpen()) { showToast(ok ? MSG_COPIED : MSG_FAILED); return; }
        if (ok) { toastOnClose = true; close(); }
        else if (status) _say(status, MSG_FAILED);
    };
    const openers: Record<string, () => void> = {
        x: () => {
            window.open(`https://x.com/intent/tweet?url=${encodeURIComponent(shareUrl())}`, '_blank', 'noopener,noreferrer');
        },
        line: () => {
            window.open(`https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(shareUrl())}`, '_blank', 'noopener,noreferrer');
        },
    };
    for (const btn of popup.querySelectorAll<HTMLButtonElement>('[data-share]')) {
        const kind = btn.dataset.share ?? '';
        if (kind === 'copy') { btn.addEventListener('click', () => { void copy(); }); continue; }
        const run = openers[kind];
        if (run) btn.addEventListener('click', () => { close(); run(); });
    }
}

// open(opener?: HTMLElement | null): void / close(): void / isOpen(): boolean
// opener には閉じたときにフォーカスを戻す要素を渡す（メニューの項目は閉じたパネルの中にいる）。
export function open(opener?: HTMLElement | null): void {
    if (_popup) sheet.open(_popup, { opener });
}

export function close(): void {
    if (_popup) sheet.close(_popup);
}

export function isOpen(): boolean {
    return sheet.isOpen(_popup);
}
