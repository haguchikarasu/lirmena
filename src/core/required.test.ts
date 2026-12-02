// @vitest-environment node
/*
 * core/required.test.ts
 * core/required.ts（必ずあるはずの値を取り出す。無ければ名前つきの例外）の仕様駆動テスト。
 * IF: required<T>(value: T | null | undefined, what: string): T
 */

import { describe, expect, it } from 'vitest';
import { required } from './required';

describe('required — 必ずあるはずの値', () => {
    it('値があればそのまま返す（0・空文字・false も「ある」）', () => {
        const obj = { a: 1 };
        expect(required(obj, 'obj')).toBe(obj);
        expect(required(0, '数')).toBe(0);
        expect(required('', '文字列')).toBe('');
        expect(required(false, '真偽値')).toBe(false);
    });

    it('null・undefined なら、探した物の名前を入れた例外を投げる', () => {
        expect(() => required(null, '#idx-bm-row-tpl')).toThrow('#idx-bm-row-tpl が無い');
        expect(() => { required(undefined, '目次の行のひな形'); }).toThrow('目次の行のひな形 が無い');
    });
});
