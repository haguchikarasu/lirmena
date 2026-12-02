/*
 * state-forward.test.ts
 * 対象: state.ts の「進む系」の行き先計算（getNextUrl / getTitleEnterUrl / getTitlePrevUrl・getTitlePrevAddress /
 *       getAfterwordUrlIfEndOfVolume / getAfterwordNextUrl / getAfterwordPrevAddress）。
 *       戻る系（getPrevUrl / getPrevAddress）と ?dev の引き継ぎは state.test.ts が持つ。
 * 方針: 期待値は要件 06-1（「ページ遷移時の処理」「次の ep がない場合」）・IF コメントから決める（仕様駆動。実装ミラー禁止）。
 *   - 本文末の進行：次 sec 本文／最終公開 sec なら次 ep のタイトル／次 ep が無い・未公開なら null（目次へ）
 *   - タイトルの「本文を読む」：当 ep の先頭公開 sec ／「戻る」：前の公開 ep の最終公開 sec（無ければ null）
 *   - あとがきの「次へ」：次巻の先頭 ep のタイトル。次巻が無い・公開 sec が 0 件なら null（目次へ）
 * fixture: e2e/_records.ts の buildStory と同じ 2 巻構成（vol1 = ep1[s1,s2]・ep2[s1,s2,s3]、vol2 = ep5[s1,s2,s3（未公開）]）。
 *   e2e は depcruise の対象外で import できないため、同じ形をここで組む。公開状態の差し替えは buildStory の publish / unpublish と同じ書式。
 * 環境: jsdom 不要（純粋なデータ計算）。各テストは init / initAfterword で状態を作り直して隔離する。
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
    init,
    initAfterword,
    getNextUrl,
    getTitleEnterUrl,
    getTitlePrevUrl,
    getTitlePrevAddress,
    getAfterwordUrlIfEndOfVolume,
    getAfterwordNextUrl,
    getAfterwordPrevAddress,
} from './state';
import type { StoryData } from './types';

type Opts = { unpublish?: string[]; afterword1?: boolean };

const pad = (n: number): string => String(n).padStart(2, '0');

// e2e/_records.ts の buildStory と同じ 2 巻構成。unpublish のキーは "EE-SS"
function build(opts: Opts = {}): StoryData {
    const ep = (id: number, secs: Array<[number, boolean]>) => ({
        id,
        title: `第${id}話の題`,
        sections: secs.map(([s, base]) => ({
            id: s,
            published: opts.unpublish?.includes(`${pad(id)}-${pad(s)}`) ? false : base,
        })),
    });
    return [
        {
            volume: 1,
            epRange: [1, 2],
            afterword: { published: opts.afterword1 ?? true },
            episodes: [ep(1, [[1, true], [2, true]]), ep(2, [[1, true], [2, true], [3, true]])],
        },
        {
            volume: 2,
            epRange: [5, 5],
            afterword: { published: false },
            episodes: [ep(5, [[1, true], [2, true], [3, false]])],
        },
    ] as StoryData;
}

const at = (story: StoryData, ep: number, sec: number): void => init(story, { ep, sec });

const VOL1_ALL = ['01-01', '01-02', '02-01', '02-02', '02-03'];

beforeEach(() => {
    init(build(), { ep: 1, sec: 1 });
});

describe('getNextUrl（本文末の「次へ」）', () => {
    const cases: Array<[string, Opts, [number, number], string | null]> = [
        ['通常：次の公開 sec の本文', {}, [1, 1], '01-02.html'],
        ['ep 内の途中 sec でも次の sec', {}, [2, 1], '02-02.html'],
        ['ep の最終 sec → 次 ep のタイトル', {}, [1, 2], '02-00.html'],
        ['巻の境界（vol1 末 → vol2 先頭 ep）→ 次巻の ep のタイトル（ep 番号は連番でなくてよい）', {}, [2, 3], '05-00.html'],
        ['最終 vol の最終公開 sec → null（目次へ）', {}, [5, 2], null],
        ['ep 末の sec が未公開で、次巻は公開済み → 手前の公開 sec から次巻のタイトルへ', { unpublish: ['02-03'] }, [2, 2], '05-00.html'],
        ['巻の途中で次の ep が未公開（公開 sec が 0 件）→ null', { unpublish: ['02-01', '02-02', '02-03'] }, [1, 2], null],
        ['次巻に公開 sec が 0 件 → null', { unpublish: ['05-01', '05-02'] }, [2, 3], null],
        ['次巻に公開 sec が 0 件でも、ep 内に次 sec があればそちらへ', { unpublish: ['05-01', '05-02'] }, [2, 1], '02-02.html'],
    ];
    it.each(cases)('%s', (_name, opts, [ep, sec], expected) => {
        at(build(opts), ep, sec);
        expect(getNextUrl()).toBe(expected);
    });
});

describe('getTitleEnterUrl（タイトルの「本文を読む」）', () => {
    const cases: Array<[string, Opts, number, string | null]> = [
        ['通常：当 ep の sec1', {}, 1, '01-01.html'],
        ['巻頭でない ep でも当 ep の sec1', {}, 5, '05-01.html'],
        ['sec1 が未公開でも先頭の公開 sec', { unpublish: ['02-01'] }, 2, '02-02.html'],
        ['公開 sec が 0 件 → null', { unpublish: ['05-01', '05-02'] }, 5, null],
    ];
    it.each(cases)('%s', (_name, opts, ep, expected) => {
        at(build(opts), ep, 1);
        expect(getTitleEnterUrl()).toBe(expected);
    });
});

describe('getTitlePrevUrl / getTitlePrevAddress（タイトルの「戻る」）', () => {
    const cases: Array<[string, Opts, number, string | null, { ep: number; sec: number } | null]> = [
        ['第 1 話（先頭 ep）→ 行き先なし', {}, 1, null, null],
        ['通常：前 ep の最終 sec', {}, 2, '01-02.html', { ep: 1, sec: 2 }],
        ['巻の境界：vol2 先頭 ep → 前巻の最終 ep の最終 sec', {}, 5, '02-03.html', { ep: 2, sec: 3 }],
        ['前 ep の末尾が未公開 → 最終「公開」sec', { unpublish: ['02-03'] }, 5, '02-02.html', { ep: 2, sec: 2 }],
        ['前 ep が丸ごと未公開 → さらに前の公開 ep の最終 sec へ遡る', { unpublish: ['02-01', '02-02', '02-03'] }, 5, '01-02.html', { ep: 1, sec: 2 }],
        ['前の ep がすべて未公開 → null', { unpublish: ['01-01', '01-02'] }, 2, null, null],
        ['遡った先にも公開 ep が無い（vol1 全体が未公開）→ null', { unpublish: VOL1_ALL }, 5, null, null],
    ];
    it.each(cases)('%s', (_name, opts, ep, url, addr) => {
        at(build(opts), ep, 1);
        expect(getTitlePrevUrl()).toBe(url);
        expect(getTitlePrevAddress()).toEqual(addr);
    });
});

describe('getAfterwordUrlIfEndOfVolume（本文末の「第◯巻あとがき」）', () => {
    const cases: Array<[string, Opts, [number, number], string | null]> = [
        ['巻末の公開 sec かつあとがき公開済み → あとがきページ', {}, [2, 3], 'vol01-afterword.html'],
        ['巻の途中の sec → null', {}, [2, 2], null],
        ['ep 末（巻末ではない）→ null', {}, [1, 2], null],
        ['あとがき未公開 → 巻末でも null', { afterword1: false }, [2, 3], null],
        ['巻末 sec が未公開なら、その手前の公開 sec が巻末', { unpublish: ['02-03'] }, [2, 2], 'vol01-afterword.html'],
        ['最終 vol（あとがき未公開）の巻末 → null', {}, [5, 2], null],
    ];
    it.each(cases)('%s', (_name, opts, [ep, sec], expected) => {
        at(build(opts), ep, sec);
        expect(getAfterwordUrlIfEndOfVolume()).toBe(expected);
    });
});

describe('getAfterwordNextUrl / getAfterwordPrevAddress（あとがきの「次へ」「戻る」）', () => {
    const cases: Array<[string, Opts, number, string | null, { ep: number; sec: number } | null]> = [
        ['vol1 のあとがき → 次巻の先頭 ep のタイトル（sec1 へ直行しない）／戻りは vol1 の巻末公開 sec', {}, 1, '05-00.html', { ep: 2, sec: 3 }],
        ['最終 vol のあとがき → 次巻なしで null', {}, 2, null, { ep: 5, sec: 2 }],
        ['次巻に公開 sec が 0 件 → null', { unpublish: ['05-01', '05-02'] }, 1, null, { ep: 2, sec: 3 }],
        ['巻末の sec が未公開 → 戻りは最終「公開」sec', { unpublish: ['02-03'] }, 1, '05-00.html', { ep: 2, sec: 2 }],
        ['自 vol に公開 sec が 0 件 → 戻りは null', { unpublish: VOL1_ALL }, 1, '05-00.html', null],
        ['story に無い vol → どちらも null', {}, 9, null, null],
    ];
    it.each(cases)('%s', (_name, opts, vol, nextUrl, prevAddr) => {
        initAfterword(build(opts), vol);
        expect(getAfterwordNextUrl()).toBe(nextUrl);
        expect(getAfterwordPrevAddress()).toEqual(prevAddr);
    });

    it('本文モードではあとがきの行き先は null（モードを取り違えて返さない）', () => {
        at(build(), 2, 3);
        expect(getAfterwordNextUrl()).toBeNull();
        expect(getAfterwordPrevAddress()).toBeNull();
    });
});
