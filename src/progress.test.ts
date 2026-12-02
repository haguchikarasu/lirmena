/*
 * progress.test.ts — 進捗バー（src/progress.ts）。
 *   update は #progress-fill の --progress（0〜1）だけを書く。width は書かない（塗りの長さは _progress.css の scale が出す）。
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as progress from './progress';
import { required } from './core/required';

const fill = (): HTMLElement => required(document.getElementById('progress-fill'), 'progress-fill');
const bar = (): HTMLElement => required(document.getElementById('progress-bar'), 'progress-bar');

beforeEach(() => {
    document.body.innerHTML = '<div id="progress-bar" hidden><div id="progress-fill"></div></div>';
});

describe('progress.update', () => {
    it('進捗率を --progress に書き、バーを出す', () => {
        progress.update(0.5);
        expect(fill().style.getPropertyValue('--progress')).toBe('0.5000');
        expect(bar().hidden).toBe(false);
    });

    it.each([[-0.2, '0.0000'], [1.7, '1.0000']])('範囲の外（%s）は 0〜1 に収める', (input, expected) => {
        progress.update(input);
        expect(fill().style.getPropertyValue('--progress')).toBe(expected);
    });

    it('width は書かない', () => {
        progress.update(0.5);
        expect(fill().style.width).toBe('');
    });

    it('バーが無いページでは何もしない', () => {
        document.body.innerHTML = '';
        expect(() => { progress.update(0.5); }).not.toThrow();
    });
});

describe('progress.hide', () => {
    it('バーを隠す', () => {
        progress.update(0.5);
        progress.hide();
        expect(bar().hidden).toBe(true);
    });
});

describe('_progress.css', () => {
    const css = readFileSync(resolve(__dirname, 'styles/_progress.css'), 'utf8');
    const rules = [...css.matchAll(/#progress-fill \{[^}]*\}/g)].map((m) => m[0]);

    it('塗りは --progress を scale で使い、width を動かさない', () => {
        expect(rules[0]).toMatch(/scale:\s*var\(--progress, 0\) 1/);
        expect(rules.some((r) => /transition:\s*scale\b/.test(r))).toBe(true);
        for (const r of rules) expect(r).not.toMatch(/\bwidth\b/);
    });
});
