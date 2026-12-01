/*
 * ui/settings-panel.ts
 * 責務: 設定シート（#settings-popup）の結線。markup は差し込みの断片 templates/parts/settings.html が持ち、
 *       ここは「選ばれたら host に伝える」「host の現在値から選択状態（ラジオの checked、プリセットの .active・aria-pressed）を
 *       描き直す」だけを行う。
 *       値の保存・画面への反映は持たない（ページごとに違うので host が持つ）：
 *         本文（settings.ts）… 保存＋CSS 変数と <html data-writing-mode> への反映＋読書位置の復元（読書点はマーカーと背景も動かす）
 *         目次（index.ts）  … 保存だけ（目次は本文を持たないので反映しない。読書点のマーカーも無い）
 * export: type SettingsPanelHost
 *         init(host: SettingsPanelHost): void
 *         refresh(): void   — host の現在値から選択状態と読書点のスライダーを描き直す（シートの外で値が変わったとき）
 *         open(opener?: HTMLElement | null, opts?: { detent?: Detent }): void / close(): void / isOpen(): boolean
 * 依存: core/settings-model（型とプリセット定義）、ui/sheet（器の開閉）、ui/confirm（消す・戻す前の確認）。
 *       DOM（#settings-popup と断片の data-* 属性）。
 *       ui 層＝reader 層を import しない（.dependency-cruiser.cjs）。
 *
 * 断片の約束（templates/parts/settings.html）:
 *   .settings-opt > input[type=radio][name][value] … 設定行の選択肢（name は Settings のキー、value はその値）。
 *       選ばれているかはラジオの checked が持つ（クラスは付けない。見た目は _sheet.css が :has(:checked) で描く）。
 *       伝えるのは change＝値が変わったときだけ（もう選ばれているものを押しても何も起きない）。
 *       行の中の矢印キーとラベルのタップはブラウザが change にする
 *   .settings-preset                     … プリセットのカードの器。カードは PRESETS からここで組む（定義の単一の源を保つ）
 *   .settings-row--range input[type=range] … 読書点の位置（0〜100）。動かしている間（input）その場で host.setReadingAnchor に
 *       渡す（保存・反映は host。本文はマーカーと背景もその場で動く）。値の向きの換算は _flipAnchor の 1 か所：
 *       保存値は「大きいほど読み始め側」（読み始め端を基準にした位置）、スライダーは普通のグラフと同じく左が 0
 *       （左端＝読み始め側・右端＝読み終わり側）なので、スライダーの値 = 100 − 保存値。
 *       今の値への揃え直しは refresh() が持ち、open() で開くたびと「初期値に戻す」のあとに呼ぶ（シートの外＝マーカーの
 *       ドラッグ・キーで変わった値を拾う。シートはモーダルなので、開いている間にシートの外で値は変わらない）
 *   .settings-action[data-action]        … clear-bookmarks / clear-reached / clear-read / reset
 *   [data-sheet-close]                   … 閉じる（ui/sheet が結ぶ）
 * 4 つのボタン（栞・既読・読破を消す、設定を初期値に戻す）はどれも取り消せないので、ui/confirm の確認で
 * 「削除する」「戻す」が押されてから host を呼ぶ（Esc・背景・「やめる」は何もしない。要件 06-4）。
 * 「初期値に戻す」は読書点の位置も戻す（本文の host.reset）ので、確認文にその 1 行を添える。
 * Escape はシート（<dialog>）が閉じる＝このモジュールもページのキー処理も拾わない。
 */

import { PRESETS, activePresetId, type PresetId, type Settings } from '../core/settings-model';
import * as sheet from './sheet';
import { confirmDialog } from './confirm';

// SettingsPanelHost: パネルの操作をページへ伝える口。select / preset / reset は保存と反映まで済ませてから戻ること
// （戻ったあとパネルは current() を読み直して選択状態を描く）。
// readingAnchor / setReadingAnchor は読書点の保存値（0〜100・大きいほど読み始め側）でやり取りする（スライダーの向きはパネルが換算する）。
export type SettingsPanelHost = {
    current: () => Settings;
    select: (key: keyof Settings, value: string) => void;
    preset: (id: PresetId) => void;
    reset: () => void;
    clearBookmarks: () => void;
    clearReached: () => void;
    clearRead: () => void;
    readingAnchor: () => number;
    setReadingAnchor: (percent: number) => void;
};

let _popup: HTMLDialogElement | null = null;
let _host: SettingsPanelHost | null = null;
let _opts: HTMLInputElement[] = [];
let _presets: Array<{ btn: HTMLButtonElement; id: PresetId }> = [];
let _anchorRange: HTMLInputElement | null = null;

// 読書点の保存値 ⇔ スライダーの値の換算（どちら向きにも同じ式）。保存値は読み始め端を基準にした位置（大きいほど読み始め側）、
// スライダーは普通のグラフと同じく左が 0（左端＝読み始め側＝保存値 100）なので、100 から引く。
// _flipAnchor(value: number): number
function _flipAnchor(value: number): number {
    return 100 - value;
}

// #settings-popup の断片に結線する。断片が無いページ（器が無い・差し込み漏れ）では何もしない。
// 呼び直してもよい（テストが毎回新しい断片を差し込んで呼ぶ）。
// init(host: SettingsPanelHost): void
export function init(host: SettingsPanelHost): void {
    _host = host;
    const el = document.getElementById('settings-popup');
    _popup = el instanceof HTMLDialogElement ? el : null;
    _opts = [];
    _presets = [];
    _anchorRange = null;
    if (!_popup) return;
    const popup = _popup;
    sheet.init(popup);

    _buildPresets(popup);

    _opts = Array.from(popup.querySelectorAll<HTMLInputElement>('.settings-opt > input[type="radio"]'));
    for (const radio of _opts) {
        radio.addEventListener('change', () => {
            _host?.select(radio.name as keyof Settings, radio.value);
            refresh();
        });
    }

    const range = popup.querySelector<HTMLInputElement>('.settings-row--range input[type="range"]');
    _anchorRange = range;
    range?.addEventListener('input', () => {
        const v = Number(range.value);
        if (Number.isFinite(v)) _host?.setReadingAnchor(_flipAnchor(v));
    });

    _onAction(popup, 'clear-bookmarks', () =>
        _confirmAndRun('保存した栞をすべて削除しますか？', '削除する', () => _host?.clearBookmarks()));
    _onAction(popup, 'clear-reached', () =>
        _confirmAndRun('既読の記録をすべて削除しますか？', '削除する', () => _host?.clearReached()));
    _onAction(popup, 'clear-read', () =>
        _confirmAndRun('読破の記録をすべて削除しますか？', '削除する', () => _host?.clearRead(), 'オートセーブも一緒に削除されます。'));
    _onAction(popup, 'reset', () =>
        _confirmAndRun('表示の設定を初期値に戻しますか？', '戻す', () => {
            _host?.reset();
            // 既定値はどちらのプリセットとも一致しないので、リセット後は両カードとも非 active になるのが正。
            refresh();
        }, '読書点の位置も初期値に戻ります。'));

    refresh();
}

// host.current() から設定行のラジオの checked とプリセットの .active・aria-pressed を描き直し、
// host.readingAnchor() から読書点のスライダーの値を揃える（値の向きは _flipAnchor）。
// refresh(): void
export function refresh(): void {
    if (!_host) return;
    if (_anchorRange) _anchorRange.value = String(Math.round(_flipAnchor(_host.readingAnchor())));
    const current = _host.current();
    for (const radio of _opts) {
        radio.checked = (current[radio.name as keyof Settings] as string) === radio.value;
    }
    const active = activePresetId(current);
    for (const { btn, id } of _presets) {
        const on = id === active;
        btn.classList.toggle('active', on);
        // .active はクラス＝見た目だけなので、選択状態を支援技術にも伝える。
        // 2枚のうち1枚が選ばれる排他選択だが、ラジオにはしない（どちらも選ばれていない状態＝カスタムがあり、
        // 1 枚は内訳つきのカードなので）。設定の行はラジオ（断片）。
        btn.setAttribute('aria-pressed', String(on));
    }
}

// open(opener?: HTMLElement | null, opts?: { detent?: sheet.Detent }): void / close(): void / isOpen(): boolean
// opener には閉じたときにフォーカスを戻す要素を渡す（本文＝#menu-toggle。メニューの項目は閉じたパネルの中にいる）。
// detent を省くと断片の段（fit）。目次はスマホで 'full' を渡す（見本を出さないので全画面で開く。要件 06-7）。
// 開く前に refresh() で今の値へ揃える（読書点はシートの外＝マーカーのドラッグ・キーで変わる）。
export function open(opener?: HTMLElement | null, opts: { detent?: sheet.Detent } = {}): void {
    if (!_popup) return;
    refresh();
    sheet.open(_popup, { opener, detent: opts.detent });
}

export function close(): void {
    if (_popup) sheet.close(_popup);
}

export function isOpen(): boolean {
    return sheet.isOpen(_popup);
}

// プリセットのカードを PRESETS から .settings-preset の中に組む。
// **カードは設定の「行」ではない**（.settings-row / .settings-row__label を使わない）＝行順を検査する
// settings.test.ts の対象外に保つ。要件 06-4 の「表示設定の行」は5つのまま。
function _buildPresets(popup: HTMLElement): void {
    const box = popup.querySelector<HTMLElement>('.settings-preset');
    if (!box) return;
    box.replaceChildren();
    for (const preset of PRESETS) {
        const btn = document.createElement('button');
        btn.className = 'settings-preset__btn';
        btn.type = 'button';

        const name = document.createElement('span');
        name.className = 'settings-preset__name';
        name.textContent = preset.name;
        btn.appendChild(name);

        const desc = document.createElement('span');
        desc.className = 'settings-preset__desc';
        desc.textContent = preset.desc;
        btn.appendChild(desc);

        btn.addEventListener('click', () => {
            _host?.preset(preset.id);
            refresh();
        });
        box.appendChild(btn);
        _presets.push({ btn, id: preset.id });
    }
}

function _onAction(popup: HTMLElement, action: string, handler: () => unknown): void {
    popup.querySelector(`.settings-action[data-action="${action}"]`)?.addEventListener('click', handler);
}

// 取り消せない操作（栞・既読・読破の削除と初期値に戻す）の確認ラッパ。確定なら run()、やめたら何もしない。
// 戻り値の Promise は確認が済んだら解決する（テストが待つため）。
// _confirmAndRun(msg: string, okLabel: string, run: () => void, note?: string): Promise<void>
async function _confirmAndRun(msg: string, okLabel: string, run: () => void, note?: string): Promise<void> {
    if (await confirmDialog(msg, okLabel, note)) run();
}
