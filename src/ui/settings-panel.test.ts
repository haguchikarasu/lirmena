/*
 * ui/settings-panel.test.ts
 * 対象: ui/settings-panel.ts のうち「読書点の位置」のスライダー（host との受け渡し・値の向きの換算・開いたときの同期）。
 *   ラジオの行・プリセット・消す/戻すは settings.test.ts（本文の host を通した検査）が見る。
 * 方針: 期待値は作者の仕様から導く：
 *   - スライダーは左が 0（「読み始め側」）・右が 100（「読み終わり側」）。保存値は「大きいほど読み始め側」のまま
 *     ＝スライダーの値 = 100 − 保存値
 *   - 動かしている間（input）その場で host に渡す
 *   - シートを開いたとき・「設定を初期値に戻す」のあとに、スライダーが今の値に揃う
 * 環境: jsdom。markup は本番の断片 templates/parts/settings.html を読む（手で写さない）。host は検査用の偽物。
 *   jsdom には showModal() が無いので test-support/dialog-stub の代用を置く。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as panel from './settings-panel';
import { DEFAULTS, type Settings } from '../core/settings-model';
import { installDialogStub } from '../test-support/dialog-stub';
import { required } from '../core/required';

const PART = readFileSync(resolve(__dirname, '../../templates/parts/settings.html'), 'utf-8');

let restore: () => void = () => { /* このテストでは何もしない */ };
let anchor = 45;
const setAnchor = vi.fn((v: number) => { anchor = v; });
let reset = (): void => { /* このテストでは何もしない */ };

function host() {
    return {
        current: (): Settings => ({ ...DEFAULTS }),
        select: () => { /* このテストでは何もしない */ },
        preset: () => { /* このテストでは何もしない */ },
        reset: () => { reset(); },
        clearBookmarks: () => { /* このテストでは何もしない */ },
        clearReached: () => { /* このテストでは何もしない */ },
        clearRead: () => { /* このテストでは何もしない */ },
        readingAnchor: () => anchor,
        setReadingAnchor: setAnchor,
    };
}

const range = (): HTMLInputElement => required(document.querySelector<HTMLInputElement>('#settings-popup input[type="range"]'), '#settings-popup input[type="range"]');

beforeEach(() => {
    restore = installDialogStub();
    anchor = 45;
    setAnchor.mockClear();
    reset = () => { /* このテストでは何もしない */ };
    document.body.insertAdjacentHTML('beforeend', PART);
});
afterEach(() => {
    restore();
    document.getElementById('settings-popup')?.remove();
    vi.restoreAllMocks();
});

describe('設定シート：読書点の位置のスライダー', () => {
    it('0〜100・1 刻みのスライダーで、行の名前「読書点の位置」が label で付いている', () => {
        panel.init(host());
        const r = range();
        expect(r).not.toBeNull();
        expect([r.min, r.max, r.step]).toEqual(['0', '100', '1']);
        const label = document.querySelector<HTMLLabelElement>(`#settings-popup label[for="${r.id}"]`);
        expect(label?.textContent).toBe('読書点の位置');
    });

    it('開いた時点で、スライダーは 100 − 保存値（保存値 45 → 55、保存値 80 → 20）', () => {
        anchor = 45;
        panel.init(host());
        expect(range().value).toBe('55');
        anchor = 80;
        panel.refresh();
        expect(range().value).toBe('20');
    });

    it('右へ動かす（値を増やす）と、保存値は減る（スライダー 70 → 保存値 30）', () => {
        panel.init(host());
        range().value = '70';
        range().dispatchEvent(new Event('input', { bubbles: true }));
        expect(setAnchor).toHaveBeenLastCalledWith(30);
        range().value = '0';
        range().dispatchEvent(new Event('input', { bubbles: true }));
        expect(setAnchor).toHaveBeenLastCalledWith(100);
    });

    it('シートの外で値が変わっても、開いたときに今の値へ揃う', () => {
        panel.init(host());
        expect(range().value).toBe('55');
        anchor = 10;   // マーカーをドラッグ・キーで動かした
        panel.open();
        expect(range().value).toBe('90');
    });

    it('「設定を初期値に戻す」のあと、スライダーが戻った値に揃う', async () => {
        anchor = 70;
        reset = () => { anchor = 45; };
        panel.init(host());
        expect(range().value).toBe('30');
        // 確認の断片（#confirm-dialog）を置いていないので、ui/confirm は window.confirm に落ちる
        const spy = vi.spyOn(window, 'confirm').mockReturnValue(true);
        required(document.querySelector<HTMLButtonElement>('.settings-action[data-action="reset"]'), '.settings-action[data-action="reset"]').click();
        await new Promise((r) => { setTimeout(r, 0); });
        spy.mockRestore();
        expect(range().value).toBe('55');
    });
});
