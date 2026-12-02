/*
 * settings.test.ts
 * 対象: settings.ts の読書点（readingAnchor）ロジック／書字方向／段落の区切り／文字の太さ／設定行の並び／3クリアの callback
 *   ／プリセット（定義・適用・派生する選択表示）
 *   - 既定値・不正値フォールバック・[0,100] クランプ
 *   - localStorage 保存と CSS 変数 --reading-anchor / --font-weight 反映
 *   - lineGap は --paragraph-margin と --paragraph-indent を**セットで**駆動する（空行と字下げの排他。
 *     片方だけ書くと両方効いて二重の段落区切りに戻る。3者にまたがり depcruise では守れないのでここで検査する）
 * 方針: 期待値は要件 06-4（連続 % 値・localStorage 保存・リセットで既定へ）と IF コメントから導出する（仕様駆動）。
 * 環境: jsdom（localStorage / documentElement.style を使用）。#settings-popup が無い describe ではパネルの結線
 *   （ui/settings-panel）が早期 return する（＝init だけを見る）。パネル操作を要する describe は beforeEach で
 *   #settings-popup を置き afterEach で撤去する。置くのは本番と同じ断片 templates/parts/settings.html
 *   （ビルド時に本文シェルへ差し込まれる markup そのもの。以前は空の器を置き、settings.ts が中身を組んでいた）。
 *   各テストは localStorage.clear() ＋ init() で module 内 state（_readingAnchor）を再構築して隔離する。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { init, getReadingAnchor, setReadingAnchor, getSettings, getPresets, getActivePreset, applyPreset, isAllDefault } from './settings';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { required } from './core/required';

// 設定ポップアップの断片（本番で本文シェルへ差し込まれる markup）を body の末尾に置く。
const SETTINGS_PART = readFileSync(resolve(__dirname, '../templates/parts/settings.html'), 'utf-8');
const mountSettingsPopup = (): void => { document.body.insertAdjacentHTML('beforeend', SETTINGS_PART); };
// 消す・戻すボタンは確認（ui/confirm）を通ってから動く。確認は Promise で返るので、押したあと 1 回待つ
const settle = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });
// 確認で「戻す」「削除する」を押した扱いにして、ボタンを押し、結果が届くまで待つ
const clickConfirmed = async (btn: HTMLButtonElement | undefined): Promise<void> => {
    const spy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    btn?.click();
    await settle();
    spy.mockRestore();
};

const noop = (): void => { /* このテストでは何もしない */ };
const NOOP = { onClearBookmarks: noop, onClearReached: noop, onClearRead: noop, onWritingModeChange: noop, onReadingAnchorChange: noop };
const cssVar = () => document.documentElement.style.getPropertyValue('--reading-anchor');

beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('style');
    document.documentElement.removeAttribute('data-writing-mode');
});

describe('読書点の既定・読み込み', () => {
    it('未設定なら既定値（45）を反映する', () => {
        init(NOOP);
        expect(getReadingAnchor()).toBe(45);
        expect(cssVar()).toBe('45%');
    });

    it('保存済みの有効値を読み込む', () => {
        localStorage.setItem('lirmena.readingAnchor', '30');
        init(NOOP);
        expect(getReadingAnchor()).toBe(30);
        expect(cssVar()).toBe('30%');
    });

    it('不正値は既定値にフォールバックする', () => {
        localStorage.setItem('lirmena.readingAnchor', 'abc');
        init(NOOP);
        expect(getReadingAnchor()).toBe(45);
    });
});

describe('setReadingAnchor（永続化＋CSS 変数反映）', () => {
    beforeEach(() => { init(NOOP); });

    it('値を保存し CSS 変数へ反映する', () => {
        setReadingAnchor(60);
        expect(getReadingAnchor()).toBe(60);
        expect(localStorage.getItem('lirmena.readingAnchor')).toBe('60');
        expect(cssVar()).toBe('60%');
    });

    it('[0,100] にクランプする', () => {
        setReadingAnchor(150);
        expect(getReadingAnchor()).toBe(100);
        setReadingAnchor(-10);
        expect(getReadingAnchor()).toBe(0);
    });
});

// 仕様（要件 06-4）：読書点の値は localStorage に保存し「設定を初期値に戻す」でデフォルトへ戻す。
// 読書点は設定パネルに行を持たない（調整は画面上のマーカーのドラッグ）ため、表示設定5項目の
// リセットとは別経路（_saveAll ではなく setReadingAnchor(READING_ANCHOR_DEFAULT)）を通る＝取りこぼしやすい。
describe('設定をリセット（読書点・要件 06-4）', () => {
    beforeEach(() => {
        mountSettingsPopup();
    });
    afterEach(() => {
        document.getElementById('settings-popup')?.remove();
    });

    it('初期値に戻すと読書点が既定（45）へ戻り localStorage と CSS 変数にも反映される', async () => {
        localStorage.setItem('lirmena.readingAnchor', '70');
        init(NOOP);
        expect(getReadingAnchor()).toBe(70);
        expect(cssVar()).toBe('70%');

        await clickConfirmed([...document.querySelectorAll<HTMLButtonElement>('.settings-action')]
            .find((b) => b.textContent === '設定を初期値に戻す'));

        expect(getReadingAnchor()).toBe(45);
        expect(cssVar()).toBe('45%');
        expect(localStorage.getItem('lirmena.readingAnchor')).toBe('45');
    });
});

// 仕様（IF コメント）：getSettings() は現在の設定項目のコピーを返し、呼び出し側が書き換えても内部状態に影響しない。
describe('getSettings（現在値のスナップショット取得）', () => {
    it('init 直後はデフォルト値のコピーを返す', () => {
        init(NOOP);
        expect(getSettings()).toEqual({
            fontSize: 'medium',
            fontFamily: 'serif',
            lineGap: 'on',
            fontWeight: 'normal',
            writingMode: 'horizontal',
        });
    });

    it('返り値を書き換えても内部状態（getReadingAnchor 等）に影響しない', () => {
        init(NOOP);
        const snapshot = getSettings();
        snapshot.fontSize = 'large';
        snapshot.writingMode = 'vertical';
        expect(getSettings().fontSize).toBe('medium');
        expect(document.documentElement.getAttribute('data-writing-mode')).toBe('horizontal');
    });
});

// 仕様（計画 A-3/A-9・要件 06-4）：writingMode は CSS 変数でなく <html data-writing-mode> 属性へ反映する。
// 既定は横書き、不正値は横書きへフォールバック、リセットで横書きへ戻る。
describe('書字方向（writingMode → <html data-writing-mode> 属性）', () => {
    const mode = () => document.documentElement.getAttribute('data-writing-mode');

    describe('読み込み・反映（init）', () => {
        it('未設定なら既定の横書きを属性へ反映する', () => {
            init(NOOP);
            expect(mode()).toBe('horizontal');
        });

        it('保存済み vertical を復元して属性へ反映する', () => {
            localStorage.setItem('lirmena.writingMode', 'vertical');
            init(NOOP);
            expect(mode()).toBe('vertical');
        });

        it('不正値は横書きへフォールバックする', () => {
            localStorage.setItem('lirmena.writingMode', 'sideways');
            init(NOOP);
            expect(mode()).toBe('horizontal');
        });
    });

    describe('トグル操作・リセット（#settings-popup 経由）', () => {
        beforeEach(() => {
            mountSettingsPopup();
        });
        afterEach(() => {
            document.getElementById('settings-popup')?.remove();
        });

        const findByText = (selector: string, text: string) =>
            [...document.querySelectorAll<HTMLButtonElement>(selector)].find((b) => b.textContent === text);

        // 選択肢はラジオ＝伝わるのは値が変わったときだけなので、縦書きから始めて横書きを選ぶ
        it('「横書き」を選ぶと localStorage 保存＋属性反映する', () => {
            localStorage.setItem('lirmena.writingMode', 'vertical');
            init(NOOP);
            findByText('.settings-opt', '横書き')?.click();
            expect(localStorage.getItem('lirmena.writingMode')).toBe('horizontal');
            expect(mode()).toBe('horizontal');
        });

        it('初期値に戻すと横書きへ戻る', async () => {
            localStorage.setItem('lirmena.writingMode', 'vertical');
            init(NOOP);
            expect(mode()).toBe('vertical');
            await clickConfirmed(findByText('.settings-action', '設定を初期値に戻す'));
            expect(mode()).toBe('horizontal');
            expect(localStorage.getItem('lirmena.writingMode')).toBe('horizontal');
        });

        // 仕様（A-4）：書字方向が実際に変わったときだけ onWritingModeChange を呼ぶ（main.ts が切替前位置を新方向へ復元する）。
        it('書字方向を実際に変えたときだけ onWritingModeChange を呼ぶ', () => {
            let calls = 0;
            init({ ...NOOP, onWritingModeChange: () => { calls++; } });
            // 横書き（既定）で「縦書き」を選ぶ＝変化あり → 1回
            findByText('.settings-opt', '縦書き')?.click();
            expect(calls).toBe(1);
            // すでに縦書きで「縦書き」を再選択＝変化なし → 増えない
            findByText('.settings-opt', '縦書き')?.click();
            expect(calls).toBe(1);
            // 「横書き」へ＝変化あり → 2回
            findByText('.settings-opt', '横書き')?.click();
            expect(calls).toBe(2);
        });

        it('書字方向以外の設定変更では onWritingModeChange を呼ばない', () => {
            let calls = 0;
            init({ ...NOOP, onWritingModeChange: () => { calls++; } });
            findByText('.settings-opt', 'ゴシック')?.click();   // フォント変更
            findByText('.settings-opt', '大')?.click();         // 文字サイズ変更
            findByText('.settings-opt', '太字')?.click();       // 文字の太さ変更
            expect(calls).toBe(0);
        });
    });
});

// 仕様（要件 06-4）：文字の太さは CSS 変数 --font-weight へ反映する（通常＝--font-weight-normal / 太字＝--font-weight-bold。
// 実値 400/600 は CSS 側で定義するので、ここでは「どの変数を指すか」だけを検証する）。
// 既定は通常、不正値は通常へフォールバック、リセットで通常へ戻る。
describe('文字の太さ（fontWeight → CSS 変数 --font-weight）', () => {
    const weightVar = () => document.documentElement.style.getPropertyValue('--font-weight');

    describe('読み込み・反映（init）', () => {
        it('未設定なら既定の通常を CSS 変数へ反映する', () => {
            init(NOOP);
            expect(weightVar()).toBe('var(--font-weight-normal)');
        });

        it('保存済み bold を復元して CSS 変数へ反映する', () => {
            localStorage.setItem('lirmena.fontWeight', 'bold');
            init(NOOP);
            expect(weightVar()).toBe('var(--font-weight-bold)');
        });

        it('不正値は通常へフォールバックする', () => {
            localStorage.setItem('lirmena.fontWeight', 'heavy');
            init(NOOP);
            expect(weightVar()).toBe('var(--font-weight-normal)');
        });
    });

    describe('トグル操作・リセット（#settings-popup 経由）', () => {
        beforeEach(() => {
            mountSettingsPopup();
        });
        afterEach(() => {
            document.getElementById('settings-popup')?.remove();
        });

        const findByText = (selector: string, text: string) =>
            [...document.querySelectorAll<HTMLButtonElement>(selector)].find((b) => b.textContent === text);

        // ボタン操作は _applySetting()（単一項目のみ反映）を通る。init 経由の _applyAll() とは別経路なので、
        // 「保存はできるのに本文へ反映されない」取りこぼしをここで捕まえる。
        it('「太字」を選ぶと localStorage 保存＋CSS 変数反映する', () => {
            init(NOOP);
            findByText('.settings-opt', '太字')?.click();
            expect(localStorage.getItem('lirmena.fontWeight')).toBe('bold');
            expect(weightVar()).toBe('var(--font-weight-bold)');
        });

        it('「通常」を選ぶと既定値へ戻して保存・反映する', () => {
            localStorage.setItem('lirmena.fontWeight', 'bold');
            init(NOOP);
            findByText('.settings-opt', '通常')?.click();
            expect(localStorage.getItem('lirmena.fontWeight')).toBe('normal');
            expect(weightVar()).toBe('var(--font-weight-normal)');
        });

        it('初期値に戻すと通常へ戻る', async () => {
            localStorage.setItem('lirmena.fontWeight', 'bold');
            init(NOOP);
            expect(weightVar()).toBe('var(--font-weight-bold)');
            await clickConfirmed(findByText('.settings-action', '設定を初期値に戻す'));
            expect(weightVar()).toBe('var(--font-weight-normal)');
            expect(localStorage.getItem('lirmena.fontWeight')).toBe('normal');
        });
    });
});

// 仕様（要件 06-4）：段落の区切りは空行か字下げのどちらか一方で表す。lineGap は CSS 変数を 2 本
// （--paragraph-margin / --paragraph-indent）**セットで**駆動し、片方だけ書くと両方効いて二重の区切りに戻る。
// この排他は settings / renderer / CSS の 3 者にまたがり import 辺が無いため depcruise では原理的に守れない
// （architecture.md「段落の区切りの所在」）。init・ボタン操作・リセットの 3 経路すべてで両方の変数を検証する。
describe('段落の区切り（lineGap → CSS 変数 --paragraph-margin / --paragraph-indent）', () => {
    const pair = () => [
        document.documentElement.style.getPropertyValue('--paragraph-margin'),
        document.documentElement.style.getPropertyValue('--paragraph-indent'),
    ];
    const 空行あり = ['var(--paragraph-margin-on)', 'var(--paragraph-indent-on)'];
    const 空行なし = ['var(--paragraph-margin-off)', 'var(--paragraph-indent-off)'];

    describe('読み込み・反映（init）', () => {
        it('未設定なら既定の「あり」＝空行 1em・字下げ 0 を反映する', () => {
            init(NOOP);
            expect(pair()).toEqual(空行あり);
        });

        it('保存済み off を復元して 空行 0・字下げ 1em を反映する', () => {
            localStorage.setItem('lirmena.lineGap', 'off');
            init(NOOP);
            expect(pair()).toEqual(空行なし);
        });

        it('不正値は「あり」へフォールバックする', () => {
            localStorage.setItem('lirmena.lineGap', 'both');
            init(NOOP);
            expect(pair()).toEqual(空行あり);
        });
    });

    describe('トグル操作・リセット（#settings-popup 経由）', () => {
        beforeEach(() => {
            mountSettingsPopup();
        });
        afterEach(() => {
            document.getElementById('settings-popup')?.remove();
        });

        const findByText = (selector: string, text: string) =>
            [...document.querySelectorAll<HTMLButtonElement>(selector)].find((b) => b.textContent === text);

        // ボタン操作は _applySetting()（単一項目のみ反映）を通る。init 経由の _applyAll() とは別経路なので、
        // 「片方の変数だけ書いた」取りこぼしをここで捕まえる。
        it('「なし」を選ぶと 空行 0・字下げ 1em を保存＋反映する', () => {
            init(NOOP);
            findByText('.settings-opt', 'なし')?.click();
            expect(localStorage.getItem('lirmena.lineGap')).toBe('off');
            expect(pair()).toEqual(空行なし);
        });

        it('「あり」を選ぶと 空行 1em・字下げ 0 へ戻して保存＋反映する', () => {
            localStorage.setItem('lirmena.lineGap', 'off');
            init(NOOP);
            findByText('.settings-opt', 'あり')?.click();
            expect(localStorage.getItem('lirmena.lineGap')).toBe('on');
            expect(pair()).toEqual(空行あり);
        });

        it('初期値に戻すと「あり」へ戻り、2 本とも書き換わる', async () => {
            localStorage.setItem('lirmena.lineGap', 'off');
            init(NOOP);
            expect(pair()).toEqual(空行なし);
            await clickConfirmed(findByText('.settings-action', '設定を初期値に戻す'));
            expect(pair()).toEqual(空行あり);
            expect(localStorage.getItem('lirmena.lineGap')).toBe('on');
        });
    });
});

// 仕様（要件 06-4）：表示設定の行は「書字方向 → 段落間の空行 → フォント → 文字サイズ → 文字の太さ」の順に表示する。
// 並びは断片 templates/parts/settings.html の 1 か所で、目次ページ（index.html）も同じ断片を差し込む（以前は二重実装で、
// e2e の settings-order.spec.ts が一致を見ていた）。
describe('表示設定の行順（要件 06-4）', () => {
    beforeEach(() => {
        mountSettingsPopup();
    });
    afterEach(() => {
        document.getElementById('settings-popup')?.remove();
    });

    // 行はラジオのまとまり（<fieldset>＋<legend>）。name が Settings のキーで、行ごとに 1 つだけ選ばれている
    // （Tab で止まるのが行ごとに 1 つ・矢印キーで選ぶ、はブラウザの動き＝e2e/settings-radio.spec.ts）
    it('各行は fieldset で、名前は legend、選択肢は同じ name のラジオ。開いた時点で行ごとに 1 つ選ばれている', () => {
        init(NOOP);
        // ラジオの行（fieldset）。最後の「読書点の位置」はスライダーの行で、下の別の検査が見る
        const rows = [...document.querySelectorAll('fieldset.settings-row')];
        expect(rows.map((r) => r.tagName)).toEqual(['FIELDSET', 'FIELDSET', 'FIELDSET', 'FIELDSET', 'FIELDSET']);
        expect(rows.map((r) => r.firstElementChild?.tagName)).toEqual(['LEGEND', 'LEGEND', 'LEGEND', 'LEGEND', 'LEGEND']);
        const names = rows.map((r) => [...new Set([...r.querySelectorAll<HTMLInputElement>('input[type="radio"]')].map((i) => i.name))]);
        expect(names).toEqual([['writingMode'], ['lineGap'], ['fontFamily'], ['fontSize'], ['fontWeight']]);
        expect(rows.map((r) => r.querySelectorAll('input:checked').length)).toEqual([1, 1, 1, 1, 1]);
        // 選ばれているのは既定値
        expect(rows.map((r) => r.querySelector<HTMLInputElement>('input:checked')?.value))
            .toEqual(['horizontal', 'on', 'serif', 'medium', 'normal']);
    });

    it('書字方向→段落の空行→フォント→文字の大きさ→文字の太さ→読書点の位置 の順に並ぶ', () => {
        init(NOOP);
        const labels = [...document.querySelectorAll('.settings-row__label')].map((el) => el.textContent);
        expect(labels).toEqual(['書字方向', '段落の空行', 'フォント', '文字の大きさ', '文字の太さ', '読書点の位置']);
    });

    // 本文の host：スライダーを動かすと、その場で読書点を保存・CSS 変数へ反映し、マーカーと背景を動かす合図
    // （onReadingAnchorChange。main.ts が tutorial へつなぐ）を送る。スライダーは左が 0＝保存値 100（読み始め側）
    it('本文：スライダーを動かすと読書点が保存・反映され、onReadingAnchorChange が呼ばれる（スライダー 70 → 保存値 30）', () => {
        let calls = 0;
        init({ ...NOOP, onReadingAnchorChange: () => { calls++; } });
        const range = required(document.querySelector<HTMLInputElement>('#settings-popup input[type="range"]'), '#settings-popup input[type="range"]');
        expect(range.value).toBe('55');
        range.value = '70';
        range.dispatchEvent(new Event('input', { bubbles: true }));
        expect(getReadingAnchor()).toBe(30);
        expect(localStorage.getItem('lirmena.readingAnchor')).toBe('30');
        expect(cssVar()).toBe('30%');
        expect(calls).toBe(1);
    });
});

// 仕様（要件 06-4）：3つの消去ボタン（栞・既読・読破）はそれぞれ独立の callback を呼ぶ＋実行前に確認（ui/confirm）を通す。
// やめた（confirm=false）なら callback を呼ばない＝localStorage も再描画も走らない。jsdom には確認の断片が無いので
// ui/confirm は window.confirm に落ちる（その落ち方自体が「確認を飛ばして消さない」ことの検査になる）。
describe('クリアボタンの3系統 callback ルーティング＋confirm 承認', () => {
    beforeEach(() => {
        mountSettingsPopup();
    });
    afterEach(() => {
        document.getElementById('settings-popup')?.remove();
        vi.restoreAllMocks();
    });

    const findByText = (selector: string, text: string) =>
        [...document.querySelectorAll<HTMLButtonElement>(selector)].find((b) => b.textContent === text);

    const setupCallbacks = () => {
        const calls = { bookmarks: 0, reached: 0, read: 0 };
        init({
            onClearBookmarks: () => { calls.bookmarks++; },
            onClearReached: () => { calls.reached++; },
            onClearRead: () => { calls.read++; },
            onWritingModeChange: () => { /* このテストでは何もしない */ },
            onReadingAnchorChange: () => { /* このテストでは何もしない */ },
        });
        return calls;
    };

    it('confirm=true のとき「栞をすべて消す」は onClearBookmarks のみを呼ぶ', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        const calls = setupCallbacks();
        findByText('.settings-action', '栞をすべて消す')?.click();
        await settle();
        expect(calls).toEqual({ bookmarks: 1, reached: 0, read: 0 });
    });

    it('confirm=true のとき「既読を消す」は onClearReached のみを呼ぶ', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        const calls = setupCallbacks();
        findByText('.settings-action', '既読を消す')?.click();
        await settle();
        expect(calls).toEqual({ bookmarks: 0, reached: 1, read: 0 });
    });

    it('confirm=true のとき「読破を消す」は onClearRead のみを呼ぶ', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(true);
        const calls = setupCallbacks();
        findByText('.settings-action', '読破を消す')?.click();
        await settle();
        expect(calls).toEqual({ bookmarks: 0, reached: 0, read: 1 });
    });

    it('confirm=false のとき 3ボタンのどれを押しても callback は呼ばれない', async () => {
        vi.spyOn(window, 'confirm').mockReturnValue(false);
        const calls = setupCallbacks();
        findByText('.settings-action', '栞をすべて消す')?.click();
        findByText('.settings-action', '既読を消す')?.click();
        findByText('.settings-action', '読破を消す')?.click();
        await settle();
        expect(calls).toEqual({ bookmarks: 0, reached: 0, read: 0 });
    });
});

// 仕様（要件 06-4）：プリセットは表示設定5項目の名前付きの組み合わせ（ウェブ小説風／書籍風）。
// 定義は core/settings-model の PRESETS が単一の源として持ち、目次も同じ定義を使う（両ページの結線は e2e/settings-preset.spec.ts）。
describe('プリセットの定義（要件 06-4）', () => {
    // desc（カードの内訳）を values から導くための表。desc を手で書き換えたときに気づけるようにする。
    const LABEL = {
        writingMode: { vertical: '縦書き', horizontal: '横書き' },
        lineGap: { on: '空行あり', off: '空行なし' },
        fontFamily: { serif: '明朝体', sans: 'ゴシック体' },
    } as const;

    it('ウェブ小説風・書籍風の2件を要件どおりの値で持つ', () => {
        init(NOOP);
        expect(getPresets()).toEqual([
            {
                id: 'web', name: 'ウェブ小説風', desc: '横書き・空行あり・ゴシック体',
                values: { writingMode: 'horizontal', lineGap: 'on', fontFamily: 'sans', fontSize: 'medium', fontWeight: 'normal' },
            },
            {
                id: 'book', name: '書籍風', desc: '縦書き・空行なし・明朝体',
                values: { writingMode: 'vertical', lineGap: 'off', fontFamily: 'serif', fontSize: 'medium', fontWeight: 'normal' },
            },
        ]);
    });

    it('カードの内訳（desc）が values から導ける文字列と一致する', () => {
        init(NOOP);
        for (const p of getPresets()) {
            const expected = `${LABEL.writingMode[p.values.writingMode]}・${LABEL.lineGap[p.values.lineGap]}・${LABEL.fontFamily[p.values.fontFamily]}`;
            expect(p.desc).toBe(expected);
        }
    });

    it('getPresets() は複製を返す（呼び出し側が書き換えても内部定義は変わらない）', () => {
        init(NOOP);
        required(getPresets()[0], 'プリセット 0').values.writingMode = 'vertical';
        expect(required(getPresets()[0], 'プリセット 0').values.writingMode).toBe('horizontal');
    });

    // この前提が崩れると「初回に読み方を質問する」導線の存在理由と、リセット後にカードが非 active になる仕様が
    // 静かに壊れる。DEFAULTS をいじったときにここで気づけるようにしておく。
    it('既定値はどちらのプリセットとも一致しない', () => {
        init(NOOP);
        expect(getActivePreset()).toBeNull();
    });

    it('isAllDefault() は init 直後 true、プリセットを当てると false', () => {
        init(NOOP);
        expect(isAllDefault()).toBe(true);
        applyPreset('book');
        expect(isAllDefault()).toBe(false);
    });
});

// 仕様（要件 06-4）：プリセットの選択状態は永続化しない派生状態。現在値が定義と完全一致するときだけ .active。
// 適用は5項目を一括で反映し、**書字方向が変わらなくても**読書位置の復元コールバックを呼ぶ。
describe('プリセットの適用と選択表示（要件 06-4）', () => {
    beforeEach(() => {
        mountSettingsPopup();
    });
    afterEach(() => {
        document.getElementById('settings-popup')?.remove();
    });

    const activeCards = () =>
        [...document.querySelectorAll('.settings-preset__btn.active .settings-preset__name')].map((el) => el.textContent);
    const activeRowValues = () =>
        [...document.querySelectorAll('fieldset.settings-row')].map((row) => row.querySelector('input:checked')?.parentElement?.textContent ?? null);
    const clickOpt = (text: string) =>
        [...document.querySelectorAll<HTMLButtonElement>('.settings-opt')].find((b) => b.textContent === text)?.click();

    it('書籍風を当てると5項目が保存され、書字方向属性と段落の CSS 変数2本が切り替わる', () => {
        init(NOOP);
        applyPreset('book');
        expect(localStorage.getItem('lirmena.writingMode')).toBe('vertical');
        expect(localStorage.getItem('lirmena.lineGap')).toBe('off');
        expect(localStorage.getItem('lirmena.fontFamily')).toBe('serif');
        expect(localStorage.getItem('lirmena.fontSize')).toBe('medium');
        expect(localStorage.getItem('lirmena.fontWeight')).toBe('normal');
        expect(document.documentElement.getAttribute('data-writing-mode')).toBe('vertical');
        // 空行と字下げは排他。片方だけ書くと二重の段落区切りに戻るので、2本セットで見る。
        expect(document.documentElement.style.getPropertyValue('--paragraph-margin')).toBe('var(--paragraph-margin-off)');
        expect(document.documentElement.style.getPropertyValue('--paragraph-indent')).toBe('var(--paragraph-indent-off)');
    });

    // 単一行の変更は「実際に変わったときだけ」呼ぶが、プリセットは最大5項目を一度に変えて文書長も動く（lineGap）。
    // ここが 0 回になっていると、横書きの読者がウェブ小説風を当てただけで読書位置を失う。
    it('書字方向が変わらないプリセットでも onWritingModeChange を呼ぶ', () => {
        let calls = 0;
        init({ ...NOOP, onWritingModeChange: () => { calls++; } });
        applyPreset('web');   // 既定 horizontal → web も horizontal
        expect(calls).toBe(1);
    });

    it('プリセットを当てると5行の選択表示も追従する', () => {
        init(NOOP);
        applyPreset('book');
        expect(activeRowValues()).toEqual(['縦書き', 'なし', '明朝', '中', '通常']);
    });

    it('当てたプリセットのカードだけが .active になる', () => {
        init(NOOP);
        applyPreset('book');
        expect(activeCards()).toEqual(['書籍風']);
        applyPreset('web');
        expect(activeCards()).toEqual(['ウェブ小説風']);
    });

    it('個別の行を変えるとカードの .active が外れる（＝カスタム）', () => {
        init(NOOP);
        applyPreset('book');
        clickOpt('大');
        expect(getActivePreset()).toBeNull();
        expect(activeCards()).toEqual([]);
    });

    it('初期値に戻すとどちらのカードも .active でなくなる', async () => {
        init(NOOP);
        applyPreset('book');
        await clickConfirmed([...document.querySelectorAll<HTMLButtonElement>('.settings-action')].find((b) => b.textContent === '設定を初期値に戻す'));
        expect(isAllDefault()).toBe(true);
        expect(activeCards()).toEqual([]);
    });

    it('プリセットは表示設定の行より前に置かれる', () => {
        init(NOOP);
        const preset = document.querySelector('.settings-preset');
        const firstRow = document.querySelector('.settings-row');
        expect(preset).not.toBeNull();
        expect(firstRow).not.toBeNull();
        expect(required(preset, '.settings-preset').compareDocumentPosition(required(firstRow, '.settings-row')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
});
