/*
 * tutorial.test.ts
 * 対象: tutorial.ts の初回ガイド（カルーセル）の開閉と送り操作。
 * 方針: 期待値は要件 06-12「初回ガイドのカルーセル」と tutorial.ts の IF コメントから導出する。
 *   <dialog> は test-support/dialog-stub の代用（open 属性の付け外しと close イベント）で動かす。
 *   代用が再現しないもの（最前面の層・Tab の閉じ込め・autofocus でフォーカスが入ること・Esc）は e2e/tutorial.spec.ts。
 *   jsdom には closedBy が無いので、背景クリックで閉じるテストは手書きの判定が働いていることの検査になる。
 *   読書点マーカー（#reading-anchor）は DOM に置かない（ここでは見ない）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDialogStub } from './test-support/dialog-stub';
import * as tutorial from './tutorial';
import * as settings from './settings';
import { required } from './core/required';

const KEY = 'lirmena.tutorialSeen';
// カードの矩形（jsdom は常に 0 を返すので代用する）
const RECT = { left: 100, top: 100, right: 500, bottom: 400, width: 400, height: 300, x: 100, y: 100, toJSON: () => ({}) };

let restore: () => void = () => { /* このテストでは何もしない */ };

function popup(): HTMLDialogElement {
    return document.getElementById('tutorial-popup') as HTMLDialogElement;
}
function q(sel: string): HTMLElement {
    return required(popup().querySelector<HTMLElement>(sel), sel);
}
function click(el: Element, x = 200, y = 200): void {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
}
function setup(tag = 'dialog'): void {
    document.body.innerHTML =
        '<button id="opener">メニュー</button><main id="main-container"></main>' +
        `<${tag} id="tutorial-popup" aria-labelledby="tutorial-title"></${tag}>`;
    tutorial.init();
    const el = required(document.getElementById('tutorial-popup'), 'tutorial-popup');
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(RECT);
}

beforeEach(() => {
    localStorage.clear();
    restore = installDialogStub();
});
afterEach(() => {
    restore();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
});

describe('初回ガイド：開く', () => {
    it('init() では開かない。open() で開き、1 枚目から始まる', () => {
        setup();
        expect(popup().open).toBe(false);
        tutorial.open();
        expect(popup().open).toBe(true);
        expect(q('.tutorial-title').textContent).toBe('この物語の読み方');
        expect(q('.tutorial-next').textContent).toBe('次へ');
        expect(q('.tutorial-prev').style.visibility).toBe('hidden');
        expect([...popup().querySelectorAll('.dot')].map(d => d.classList.contains('is-on'))).toEqual([true, false, false, false, false]);
    });

    it('器の名前になる見出しに id があり、開いたときのフォーカス先（次へ）に autofocus がある', () => {
        setup();
        expect(popup().getAttribute('aria-labelledby')).toBe('tutorial-title');
        expect(q('.tutorial-title').id).toBe('tutorial-title');
        expect(q('.tutorial-next').hasAttribute('autofocus')).toBe(true);
        expect(popup().querySelectorAll('[autofocus]').length).toBe(1);
    });

    it('閉じて開き直すと、また 1 枚目から始まる', () => {
        setup();
        tutorial.open();
        click(q('.tutorial-next'));
        click(q('.tutorial-close'));
        tutorial.open();
        expect(q('.tutorial-title').textContent).toBe('この物語の読み方');
    });

    it('openIfFirstVisit() は初回だけ開き、開いた時点で既読フラグを立てる', () => {
        setup();
        expect(tutorial.openIfFirstVisit()).toBe(true);
        expect(popup().open).toBe(true);
        expect(localStorage.getItem(KEY)).toBe('1');
        click(q('.tutorial-close'));
        expect(tutorial.openIfFirstVisit()).toBe(false);
        expect(popup().open).toBe(false);
    });

    it('showModal() が無い環境では開かず、既読フラグも立てない', () => {
        restore();
        restore = () => { /* このテストでは何もしない */ };
        setup();
        tutorial.open();
        expect(popup().hasAttribute('open')).toBe(false);
        expect(tutorial.openIfFirstVisit()).toBe(false);
        expect(localStorage.getItem(KEY)).toBeNull();
    });

    it('器が <dialog> でなければ開かず、既読フラグも立てない', () => {
        setup('section');
        tutorial.open();
        expect(required(document.getElementById('tutorial-popup'), 'tutorial-popup').hasAttribute('open')).toBe(false);
        expect(required(document.getElementById('tutorial-popup'), 'tutorial-popup').childElementCount).toBe(0);
        expect(tutorial.openIfFirstVisit()).toBe(false);
        expect(localStorage.getItem(KEY)).toBeNull();
    });
});

describe('初回ガイド：送る・閉じる', () => {
    beforeEach(() => {
        setup();
        tutorial.open();
    });

    it('「次へ」で進み、最後は「はじめる」になって、押すと閉じる', () => {
        const titles: (string | null)[] = [];
        for (let i = 0; i < 4; i++) {
            click(q('.tutorial-next'));
            titles.push(q('.tutorial-title').textContent);
        }
        expect(titles).toEqual(['「読書点」ってなに？', '読書点は動かせる', '右下のメニュー', 'さあ、読みはじめましょう']);
        expect(q('.tutorial-next').textContent).toBe('はじめる');
        click(q('.tutorial-next'));
        expect(popup().open).toBe(false);
    });

    it('「もどる」で前へ戻る（1 枚目では隠れている）', () => {
        click(q('.tutorial-next'));
        expect(q('.tutorial-prev').style.visibility).toBe('visible');
        click(q('.tutorial-prev'));
        expect(q('.tutorial-title').textContent).toBe('この物語の読み方');
        expect(q('.tutorial-prev').style.visibility).toBe('hidden');
    });

    it('カード地（ボタン以外の中身）を押すと次へ進む', () => {
        click(q('.tutorial-text'));
        expect(q('.tutorial-title').textContent).toBe('「読書点」ってなに？');
        expect(popup().open).toBe(true);
    });

    it('カード自身の余白（対象は dialog・座標は器の中）を押すと次へ進む', () => {
        click(popup(), 105, 105);
        expect(q('.tutorial-title').textContent).toBe('「読書点」ってなに？');
        expect(popup().open).toBe(true);
    });

    it.each([[50, 200], [600, 200], [200, 50], [200, 450]])('背景（対象は dialog・座標 %i,%i は器の外）を押すと閉じる', (x, y) => {
        click(popup(), x, y);
        expect(popup().open).toBe(false);
        expect(q('.tutorial-title').textContent).toBe('この物語の読み方');   // 進んでいない
    });

    it('× で閉じる', () => {
        click(q('.tutorial-close'));
        expect(popup().open).toBe(false);
    });
});

describe('初回ガイド：閉じたあとのフォーカス', () => {
    it('opener を渡して開くと、どの閉じ方でも閉じたあと opener にフォーカスが戻る', () => {
        setup();
        const opener = required(document.getElementById('opener'), 'opener');
        tutorial.open({ opener });
        click(q('.tutorial-close'));
        expect(document.activeElement).toBe(opener);

        opener.blur();
        tutorial.open({ opener });
        popup().close();   // Esc はブラウザが閉じる（close イベントだけが来る）
        expect(document.activeElement).toBe(opener);
    });

    it('opener を渡さずに開くと、閉じてもフォーカスを動かさない（ブラウザに任せる）。前の opener も残らない', () => {
        setup();
        const opener = required(document.getElementById('opener'), 'opener');
        tutorial.open({ opener });
        click(q('.tutorial-close'));
        opener.blur();
        tutorial.open();
        click(q('.tutorial-close'));
        expect(document.activeElement).toBe(document.body);
    });
});

// ── 読書点をキーボードで動かす（仕様：読み始め側の三角だけが Tab の停止先。画面の向きのとおりに動く） ──
// 値は大きいほど読み始め側（縦書き＝右、横書き＝上）。1 回 2%、Shift つきで 10%。Ctrl・Alt・Meta つきは受けない。
// 縦書きの ↑↓・横書きの ←→ は受けない（keyscroll に任せる）。
describe('読書点のキー：解釈（resolveAnchorKey）', () => {
    const k = (key: string, mode: 'vertical' | 'horizontal', mods: Partial<{ shift: boolean; ctrl: boolean; alt: boolean; meta: boolean }> = {}) =>
        tutorial.resolveAnchorKey({ key, shift: false, ctrl: false, alt: false, meta: false, mode, ...mods });

    it('縦書きは → で増やし ← で減らす（画面の右＝読み始め側）', () => {
        expect(k('ArrowRight', 'vertical')).toBe(2);
        expect(k('ArrowLeft', 'vertical')).toBe(-2);
    });
    it('横書きは ↑ で増やし ↓ で減らす（画面の上＝読み始め側）', () => {
        expect(k('ArrowUp', 'horizontal')).toBe(2);
        expect(k('ArrowDown', 'horizontal')).toBe(-2);
    });
    it('Shift つきは 10%', () => {
        expect(k('ArrowRight', 'vertical', { shift: true })).toBe(10);
        expect(k('ArrowDown', 'horizontal', { shift: true })).toBe(-10);
    });
    it('縦書きの ↑↓・横書きの ←→ は受けない', () => {
        expect(k('ArrowUp', 'vertical')).toBeNull();
        expect(k('ArrowDown', 'vertical')).toBeNull();
        expect(k('ArrowLeft', 'horizontal')).toBeNull();
        expect(k('ArrowRight', 'horizontal')).toBeNull();
    });
    it('Ctrl・Alt・Meta つきは受けない', () => {
        expect(k('ArrowRight', 'vertical', { ctrl: true })).toBeNull();
        expect(k('ArrowUp', 'horizontal', { alt: true })).toBeNull();
        expect(k('ArrowUp', 'horizontal', { meta: true })).toBeNull();
    });
    it('矢印以外は受けない', () => {
        for (const key of [' ', 'Enter', 'Home', 'End', 'PageUp', 'PageDown', 'Tab']) expect(k(key, 'vertical')).toBeNull();
    });
});

describe('読書点のキー：マーカーの上で押す', () => {
    const ANCHOR_KEY = 'lirmena.readingAnchor';
    // 読書点の起点は settings の現在値（モジュールの状態）なので、毎回 start に揃えてから始める
    function setupMarker(mode: 'vertical' | 'horizontal', start = 45): { top: HTMLButtonElement; bottom: HTMLButtonElement; status: HTMLElement } {
        settings.setReadingAnchor(start);
        localStorage.removeItem(ANCHOR_KEY);
        document.documentElement.setAttribute('data-writing-mode', mode);
        document.body.innerHTML =
            '<main id="main-container" tabindex="-1"><article id="scene-content"></article><div id="reading-anchor" hidden></div></main>' +
            '<p id="reading-anchor-status" aria-live="polite"></p>';
        tutorial.init();
        return {
            top: required(document.querySelector<HTMLButtonElement>('.reading-anchor-cap--top'), '.reading-anchor-cap--top'),
            bottom: required(document.querySelector<HTMLButtonElement>('.reading-anchor-cap--bottom'), '.reading-anchor-cap--bottom'),
            status: required(document.getElementById('reading-anchor-status'), 'reading-anchor-status'),
        };
    }
    function press(el: Element, key: string, mods: KeyboardEventInit = {}): KeyboardEvent {
        const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods });
        el.dispatchEvent(e);
        return e;
    }
    afterEach(() => {
        vi.useRealTimers();
        document.documentElement.removeAttribute('data-writing-mode');
        document.documentElement.className = '';
    });

    it('読み始め側の三角だけが Tab の停止先で、名前は「読書点を移動（矢印キーで動かせます）」。もう一方は読み上げから隠す', () => {
        const { top, bottom } = setupMarker('vertical');
        expect(top.hasAttribute('tabindex')).toBe(false);
        expect(top.getAttribute('aria-label')).toBe('読書点を移動（矢印キーで動かせます）');
        expect(top.hasAttribute('aria-hidden')).toBe(false);
        expect(bottom.getAttribute('tabindex')).toBe('-1');
        expect(bottom.getAttribute('aria-hidden')).toBe('true');
    });

    it('縦書きで → を押すと 2% 増えて保存され、キーは preventDefault される', () => {
        const { top } = setupMarker('vertical', 45);
        const e = press(top, 'ArrowRight');
        expect(e.defaultPrevented).toBe(true);
        expect(localStorage.getItem(ANCHOR_KEY)).toBe('47');
        expect(document.documentElement.style.getPropertyValue('--reading-anchor')).toBe('47%');
    });

    it('横書きで Shift+↓ は 10% 減る。0 未満にはならない', () => {
        const { top } = setupMarker('horizontal', 5);
        press(top, 'ArrowUp');                 // 5 → 7
        expect(localStorage.getItem(ANCHOR_KEY)).toBe('7');
        press(top, 'ArrowDown', { shiftKey: true });
        expect(localStorage.getItem(ANCHOR_KEY)).toBe('0');
    });

    it('100 を超えない', () => {
        const { top } = setupMarker('horizontal', 95);
        press(top, 'ArrowUp', { shiftKey: true });
        expect(localStorage.getItem(ANCHOR_KEY)).toBe('100');
    });

    it('受けないキー（縦書きの ↓・Ctrl つき）は preventDefault せず、値も変えない', () => {
        const { top } = setupMarker('vertical');
        expect(press(top, 'ArrowDown').defaultPrevented).toBe(false);
        expect(press(top, 'ArrowRight', { ctrlKey: true }).defaultPrevented).toBe(false);
        expect(localStorage.getItem(ANCHOR_KEY)).toBeNull();
    });

    it('動かした向きを見えない知らせに書き、1 秒ほどで消す（数値は読ませない）', () => {
        vi.useFakeTimers();
        const { top, status } = setupMarker('vertical');
        press(top, 'ArrowRight');
        expect(status.textContent).toBe('読書点を読み始め側へ動かしました');
        press(top, 'ArrowLeft');
        expect(status.textContent).toBe('読書点を読み終わり側へ動かしました');
        vi.advanceTimersByTime(1500);
        expect(status.textContent).toBe('');
    });

    it('開幕へ戻ったとき、読書点にあったフォーカスは「読み進める」へ移る', async () => {
        const { top } = setupMarker('horizontal');
        document.body.insertAdjacentHTML('afterbegin', '<button id="opening-start" type="button">読み進める</button>');
        top.focus();
        expect(document.activeElement).toBe(top);
        document.documentElement.classList.add('at-opening');
        await Promise.resolve();   // MutationObserver の通知を待つ
        expect(document.activeElement?.id).toBe('opening-start');
    });

    it('鑑賞モードに入ったとき、読書点にあったフォーカスは本文へ移る（本文は Tab の停止先に残さない）', async () => {
        const { top } = setupMarker('horizontal');
        top.focus();
        document.documentElement.classList.add('is-immersive');
        await Promise.resolve();
        const body = required(document.getElementById('scene-content'), 'scene-content');
        expect(document.activeElement).toBe(body);
        document.documentElement.classList.remove('is-immersive');
        top.focus();
        expect(body.hasAttribute('tabindex')).toBe(false);
    });

    it('隠れている最中（消えるフェードの間）に読書点へフォーカスが来たら、その場で移す', () => {
        const { top } = setupMarker('horizontal');
        document.body.insertAdjacentHTML('afterbegin', '<button id="opening-start" type="button">読み進める</button>');
        document.documentElement.classList.add('at-opening');
        top.focus();
        expect(document.activeElement?.id).toBe('opening-start');
        document.documentElement.className = 'is-immersive';
        top.focus();
        expect(document.activeElement).toBe(document.getElementById('scene-content'));
    });
});

describe('チュートリアルの文：読書点は動かせる', () => {
    it('設定の「読書点の位置」とキーボードでも動かせることを書いている', () => {
        setup();
        tutorial.open();
        click(q('.tutorial-next'));
        click(q('.tutorial-next'));
        expect(q('.tutorial-title').textContent).toBe('読書点は動かせる');
        expect(q('.tutorial-text').innerHTML).toContain('<em>設定</em>の「読書点の位置」や、キーボード（Tab で選んで矢印キー）でも動かせます。');
    });
});
