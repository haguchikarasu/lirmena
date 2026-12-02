/*
 * ui/share.test.ts
 * 対象: ui/share.ts の共有シート（リンクをコピー／X でポスト／LINE でシェア）の結線と open / close / isOpen。
 * 方針: 期待値は share.ts 冒頭の IF コメントから導く（仕様駆動）。
 *   共有 URL は ?dev 等のクエリと # を落とした正規 URL（location.origin + location.pathname）。
 *   押したらまずシートを閉じてから動作する。markup は実物の断片 templates/parts/share.html を読んで入れる。
 *   リファクタリング前の安全網＝今の仕様をそのまま置く。
 * 環境: jsdom。<dialog> は test-support/dialog-stub の代用。モジュールの状態（_popup）はテストごとに
 *   vi.resetModules() して動的 import し直して戻す。navigator.clipboard は jsdom に無いので置く。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { installDialogStub } from '../test-support/dialog-stub';
import { required } from '../core/required';

const SHARE_HTML = readFileSync(resolve(__dirname, '../../templates/parts/share.html'), 'utf-8');

async function load(): Promise<typeof import('./share')> {
    vi.resetModules();
    return import('./share');
}

const btn = (kind: string) => required(document.querySelector<HTMLButtonElement>(`[data-share="${kind}"]`), `[data-share="${kind}"]`);
const OPEN_ARGS = ['_blank', 'noopener,noreferrer'];

let restoreDialog: () => void;
let writeText: Mock<(text: string) => Promise<void>>;
let openSpy: ReturnType<typeof vi.fn>;
const origOpen = window.open.bind(window);

beforeEach(() => {
    restoreDialog = installDialogStub();
    document.body.innerHTML = SHARE_HTML;
    history.replaceState(null, '', '/contents/vol01-ep01-sec01.html?dev=1#scene2');
    writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    openSpy = vi.fn(() => null);
    window.open = openSpy as unknown as typeof window.open;
});
afterEach(() => {
    restoreDialog();
    window.open = origOpen;
    Reflect.deleteProperty(navigator, 'clipboard');
    document.body.innerHTML = '';
    history.replaceState(null, '', '/');
});

const SHARE_URL = () => location.origin + '/contents/vol01-ep01-sec01.html';

describe('3 つの動作', () => {
    it('リンクをコピー：writeText に origin + pathname が渡る（?dev=1 と # は落ちる）', async () => {
        const share = await load();
        share.init();
        btn('copy').click();
        expect(writeText).toHaveBeenCalledTimes(1);
        expect(writeText).toHaveBeenCalledWith(SHARE_URL());
    });

    it('リンクをコピー：writeText が reject しても例外が外に漏れない', async () => {
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        writeText.mockImplementation(() => Promise.reject(new Error('denied')));
        const share = await load();
        share.init();
        expect(() => { btn('copy').click(); }).not.toThrow();
        await new Promise((r) => setTimeout(r, 0));
        expect(unhandled).not.toHaveBeenCalled();
        process.off('unhandledRejection', unhandled);
    });

    it('X でポスト：window.open に intent の URL・_blank・noopener,noreferrer', async () => {
        const share = await load();
        share.init();
        btn('x').click();
        expect(openSpy).toHaveBeenCalledTimes(1);
        expect(openSpy).toHaveBeenCalledWith(`https://x.com/intent/tweet?url=${encodeURIComponent(SHARE_URL())}`, ...OPEN_ARGS);
    });

    it('LINE でシェア：window.open に lineit の URL・_blank・noopener,noreferrer', async () => {
        const share = await load();
        share.init();
        btn('line').click();
        expect(openSpy).toHaveBeenCalledTimes(1);
        expect(openSpy).toHaveBeenCalledWith(`https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(SHARE_URL())}`, ...OPEN_ARGS);
    });

    it('X と LINE は、動作の時点ではシートが先に閉じている', async () => {
        const share = await load();
        share.init();
        const openAtCall: boolean[] = [];
        openSpy.mockImplementation(() => { openAtCall.push(share.isOpen()); return null; });

        for (const kind of ['x', 'line']) {
            share.open();
            expect(share.isOpen()).toBe(true);
            btn(kind).click();
        }
        expect(openAtCall).toEqual([false, false]);
        expect(share.isOpen()).toBe(false);
    });
});

describe('リンクをコピーの知らせ', () => {
    const status = () => required(document.getElementById('share-status'), 'share-status');
    const toast = () => required(document.getElementById('share-toast'), 'share-toast');
    // writeText の結果を待つ（await の続きが走るまで）
    const settle = () => vi.advanceTimersByTimeAsync(0);

    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('知らせの 2 つの要素は role="status" で、初めは空。成功の知らせはシートの外にある', async () => {
        const share = await load();
        share.init();
        for (const el of [status(), toast()]) {
            expect(el.getAttribute('role')).toBe('status');
            expect(el.textContent).toBe('');
        }
        expect(toast().closest('dialog')).toBeNull();
        expect(required(status().closest('dialog'), '共有ポップアップ').id).toBe('share-popup');
        expect(status().closest('button')).toBeNull();
    });

    it('成功：シートを閉じ、フォーカスが戻った後にページの下へ出し、時間が来たら消す', async () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        const share = await load();
        share.init();
        share.open(opener);
        // 文字が入った時点のフォーカス先を記録する
        const focusAtSay: (Element | null)[] = [];
        new MutationObserver(() => { if (toast().textContent) focusAtSay.push(document.activeElement); })
            .observe(toast(), { childList: true });

        btn('copy').click();
        expect(share.isOpen()).toBe(true);   // 結果が出るまでは閉じない
        await settle();
        expect(share.isOpen()).toBe(false);
        expect(toast().textContent).toBe('リンクをコピーしました');
        expect(toast().classList.contains('is-on')).toBe(true);
        expect(status().textContent).toBe('');
        expect(focusAtSay).toEqual([opener]);

        await vi.advanceTimersByTimeAsync(2499);
        expect(toast().textContent).toBe('リンクをコピーしました');
        await vi.advanceTimersByTimeAsync(1);
        expect(toast().textContent).toBe('');
        expect(toast().classList.contains('is-on')).toBe(false);
    });

    it('失敗：シートは開いたまま、中に出す。ページの下には出さない。閉じると消える', async () => {
        writeText.mockImplementation(() => Promise.reject(new Error('denied')));
        const share = await load();
        share.init();
        share.open();
        btn('copy').click();
        await settle();
        expect(share.isOpen()).toBe(true);
        expect(status().textContent).toBe('コピーできませんでした');
        expect(toast().textContent).toBe('');
        await vi.advanceTimersByTimeAsync(10000);
        expect(status().textContent).toBe('コピーできませんでした');   // 時間では消さない
        share.close();
        expect(status().textContent).toBe('');
    });

    it('navigator.clipboard が無い（https でない）ときも失敗として知らせる', async () => {
        Reflect.deleteProperty(navigator, 'clipboard');
        const share = await load();
        share.init();
        share.open();
        btn('copy').click();
        await settle();
        expect(share.isOpen()).toBe(true);
        expect(status().textContent).toBe('コピーできませんでした');
    });

    it('失敗の後にもう一度押して成功すると、閉じて成功を知らせる', async () => {
        writeText.mockImplementationOnce(() => Promise.reject(new Error('denied')));
        const share = await load();
        share.init();
        share.open();
        btn('copy').click();
        await settle();
        btn('copy').click();
        await settle();
        expect(share.isOpen()).toBe(false);
        expect(status().textContent).toBe('');
        expect(toast().textContent).toBe('リンクをコピーしました');
    });

    it('同じ文言が続くときは、末尾に改行しない空白を足して違う文字列にする', async () => {
        const share = await load();
        share.init();
        const said: string[] = [];
        for (let i = 0; i < 3; i++) {
            share.open();
            btn('copy').click();
            await settle();
            said.push(toast().textContent ?? '');
        }
        expect(said).toEqual(['リンクをコピーしました', 'リンクをコピーしました\u00A0', 'リンクをコピーしました']);
    });

    it('続けて成功したときは、消す時間を数え直す', async () => {
        const share = await load();
        share.init();
        share.open();
        btn('copy').click();
        await settle();
        await vi.advanceTimersByTimeAsync(2000);
        share.open();
        btn('copy').click();
        await settle();
        await vi.advanceTimersByTimeAsync(2000);
        expect(toast().classList.contains('is-on')).toBe(true);   // 1 回目の時間（2500）では消えない
        await vi.advanceTimersByTimeAsync(500);
        expect(toast().textContent).toBe('');
    });

    it('結果を待つ間に読者がシートを閉じていたら、失敗もページの下に出す', async () => {
        let reject!: (e: Error) => void;
        writeText.mockImplementation(() => new Promise<void>((_, rej) => { reject = rej; }));
        const share = await load();
        share.init();
        share.open();
        btn('copy').click();
        share.close();
        reject(new Error('denied'));
        await settle();
        expect(toast().textContent).toBe('コピーできませんでした');
    });
});

describe('open / close / isOpen', () => {
    it('open で開き、close で閉じる', async () => {
        const share = await load();
        share.init();
        expect(share.isOpen()).toBe(false);
        share.open();
        expect(share.isOpen()).toBe(true);
        share.close();
        expect(share.isOpen()).toBe(false);
    });

    it('閉じると opener へフォーカスが戻る', async () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        const share = await load();
        share.init();
        share.open(opener);
        share.close();
        expect(document.activeElement).toBe(opener);
    });

    it('閉じるボタンでも閉じ、opener へフォーカスが戻る', async () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        const share = await load();
        share.init();
        share.open(opener);
        required(document.querySelector<HTMLElement>('[data-sheet-close]'), '[data-sheet-close]').click();
        expect(share.isOpen()).toBe(false);
        expect(document.activeElement).toBe(opener);
    });
});

describe('断片の無いページ', () => {
    it('init・open・close が何もしない（例外を出さない）。isOpen は偽', async () => {
        document.body.innerHTML = '';
        const share = await load();
        expect(() => { share.init(); }).not.toThrow();
        expect(() => { share.open(); }).not.toThrow();
        expect(() => { share.close(); }).not.toThrow();
        expect(share.isOpen()).toBe(false);
    });
});
