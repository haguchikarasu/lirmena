// @vitest-environment node
/*
 * core/scroll-intent.test.ts
 * core/scroll-intent.ts（入力が「読者が自分で横に動かし始めた」ことを表すか）の仕様駆動テスト。
 * IF: pointerMeansScroll(pointerType: string): boolean
 *     wheelMeansHorizontal(e: { deltaX: number; deltaY: number; shiftKey: boolean }): boolean
 * 目次の表紙ギャラリーは、true のときだけ押した送りの行き先を捨てる（e2e の toc-hero は結果だけを見る）。
 */

import { describe, expect, it } from 'vitest';
import { pointerMeansScroll, wheelMeansHorizontal } from './scroll-intent';

describe('pointerMeansScroll — pointerdown の種類', () => {
    it('指・ペンは動かし始めた（捨てる）', () => {
        expect(pointerMeansScroll('touch')).toBe(true);
        expect(pointerMeansScroll('pen')).toBe(true);
    });

    it('マウスのクリックは動かさない（捨てない）', () => {
        expect(pointerMeansScroll('mouse')).toBe(false);
    });
});

describe('wheelMeansHorizontal — ホイールの向き', () => {
    it('縦だけのホイールは横に動かさない（捨てない）', () => {
        expect(wheelMeansHorizontal({ deltaX: 0, deltaY: 120, shiftKey: false })).toBe(false);
        expect(wheelMeansHorizontal({ deltaX: 0, deltaY: -120, shiftKey: false })).toBe(false);
    });

    it('横の量が縦より大きければ横（捨てる）。向きは問わない', () => {
        expect(wheelMeansHorizontal({ deltaX: 120, deltaY: 0, shiftKey: false })).toBe(true);
        expect(wheelMeansHorizontal({ deltaX: -120, deltaY: 10, shiftKey: false })).toBe(true);
    });

    it('横と縦が同じ量なら横とみなさない（斜めのトラックパッドで迷ったら捨てない側）', () => {
        expect(wheelMeansHorizontal({ deltaX: 50, deltaY: 50, shiftKey: false })).toBe(false);
    });

    it('Shift つきの縦のホイールは横（ブラウザが横に読み替える）', () => {
        expect(wheelMeansHorizontal({ deltaX: 0, deltaY: 120, shiftKey: true })).toBe(true);
    });
});
