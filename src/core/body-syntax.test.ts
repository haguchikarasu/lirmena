// @vitest-environment node
/*
 * core/body-syntax.test.ts
 * core/body-syntax.ts（本文の記法の書き損じの検出）の仕様駆動テスト。
 * IF: bgImageFiles(text: string): string[] / hasStubTag(text: string): boolean / checkBodySyntax(text: string): string[]
 * 規則の正典は要件 05-1（背景遷移タグ）・05-2（ルビ）・05-3（縦中横）・05-5（傍点）。
 */

import { describe, expect, it } from 'vitest';
import { bgImageFiles, checkBodySyntax, hasStubTag } from './body-syntax';

describe('bgImageFiles — 背景遷移タグのファイル名', () => {
    it('ファイル名を出現順に返し、シーンパラメータは含めない', () => {
        const text = '@@BG:a.avif@@\n本文\n@@BG:b.avif:xpos=70%:dim=35%@@\n本文\n@@BG:a.avif@@';
        expect(bgImageFiles(text)).toEqual(['a.avif', 'b.avif', 'a.avif']);
    });

    it('@@BG@@（黒背景）とスタブは含めない', () => {
        expect(bgImageFiles('@@BG@@\n本文\n@@BG:stub=森@@\n本文')).toEqual([]);
    });
});

describe('hasStubTag — 制作用のスタブタグ', () => {
    it('@@BG:stub=ラベル@@ を見つける（パラメータつきも）', () => {
        expect(hasStubTag('本文\n@@BG:stub=1@@\n本文')).toBe(true);
        expect(hasStubTag('@@BG:stub=森の入口:dim=30%@@')).toBe(true);
    });

    it('普通の背景・黒背景・本文中の「stub=」という文字は拾わない', () => {
        expect(hasStubTag('@@BG:a.avif@@\n@@BG@@\nstub=1 と書いた')).toBe(false);
    });
});

describe('checkBodySyntax — 正しい本文は通す', () => {
    it('タグ・パラメータ・ルビ・傍点・縦中横の正しい書き方は 0 件', () => {
        const text = [
            '冒頭の文。',
            '@@BG:alley.avif:xpos=70%:ypos=top:dim=35%@@',
            '|翠昴晶《ペラティラ》を《《探す》》。^17^歳。',
            '',
            '@@BG:room.avif:xpos=left@@',
            '@@BG@@',
            '終わり。',
        ].join('\n');
        expect(checkBodySyntax(text)).toEqual([]);
    });

    it('範囲外の値（120%・-5%）は要件どおりクランプされるので通す', () => {
        expect(checkBodySyntax('@@BG:a.avif:xpos=120%:dim=-5%@@')).toEqual([]);
    });

    it('CRLF の本文でも行番号は LF と同じ', () => {
        expect(checkBodySyntax('一行目\r\n二行目\r\n@@BG:a.avif:dim=3@@')).toEqual([
            expect.stringMatching(/^3 行目: .*% の書き忘れ/),
        ]);
    });
});

describe('checkBodySyntax — タグの書き損じ', () => {
    it('閉じ忘れ・@ の数の誤り・未知のタグは「読めない @@ か @BG」（同じ行は 1 件）', () => {
        expect(checkBodySyntax('本文\n@@BG:a.avif@\n本文')).toEqual([expect.stringMatching(/^2 行目: タグとして読めない @@ か @BG/)]);
        expect(checkBodySyntax('@BG:a.avif@@')).toEqual([expect.stringMatching(/^1 行目: タグとして読めない/)]);
        expect(checkBodySyntax('@@BGM:a.mp3@@')).toHaveLength(1);
    });

    it('@ が 1 個ずつのタグ（@BG:a.avif@）・小文字の @bg も読めない', () => {
        expect(checkBodySyntax('本文\n@BG:a.avif@')).toEqual([expect.stringMatching(/^2 行目: タグとして読めない/)]);
        expect(checkBodySyntax('@bg:a.avif@')).toEqual([expect.stringMatching(/^1 行目: タグとして読めない/)]);
    });

    it('メールアドレスのような @ だけの文字は拾わない', () => {
        expect(checkBodySyntax('連絡は a@example.jp まで')).toEqual([]);
    });

    it('ファイル名が空', () => {
        expect(checkBodySyntax('@@BG::dim=30%@@')).toEqual([expect.stringMatching(/ファイル名が空/)]);
    });

    it('キー=値 の形でない（旧記法 :70%）', () => {
        expect(checkBodySyntax('@@BG:a.avif:70%@@')).toEqual([expect.stringMatching(/キー=値 の形でない/)]);
    });

    it('未知のキー', () => {
        expect(checkBodySyntax('@@BG:a.avif:pos=70%@@')).toEqual([expect.stringMatching(/pos は未知のキー/)]);
    });

    it('同じキーが 2 回', () => {
        expect(checkBodySyntax('@@BG:a.avif:dim=30%:dim=40%@@')).toEqual([expect.stringMatching(/dim が 2 回/)]);
    });

    it('値の形：全角の数字・％、% の書き忘れ、軸の合わないキーワード', () => {
        expect(checkBodySyntax('@@BG:a.avif:xpos=７０％@@')).toEqual([expect.stringMatching(/全角の数字・％は使えない/)]);
        expect(checkBodySyntax('@@BG:a.avif:dim=35@@')).toEqual([expect.stringMatching(/% の書き忘れ/)]);
        expect(checkBodySyntax('@@BG:a.avif:xpos=top@@')).toEqual([expect.stringMatching(/xpos=top は不正/)]);
        expect(checkBodySyntax('@@BG:a.avif:dim=left@@')).toEqual([expect.stringMatching(/dim=left は不正/)]);
    });
});

describe('checkBodySyntax — 先頭行の【スタブ】', () => {
    it('先頭行が【スタブ】なら 1 件', () => {
        expect(checkBodySyntax('【スタブ】あとで書く')).toEqual([expect.stringMatching(/^1 行目: 先頭行が【スタブ】/)]);
    });

    it('2 行目以降の【スタブ】という文字は拾わない', () => {
        expect(checkBodySyntax('本文\n【スタブ】という札')).toEqual([]);
    });
});

describe('checkBodySyntax — ルビ・傍点・縦中横の対', () => {
    it('読みの閉じ忘れ（|漢字《かんじ）', () => {
        const errors = checkBodySyntax('|漢字《かんじ\n');
        expect(errors.length).toBeGreaterThan(0);
        expect(errors[0]).toMatch(/^1 行目: 対になっていない \|/);
    });

    it('単独の | ^', () => {
        expect(checkBodySyntax('一\n二|三')).toEqual([expect.stringMatching(/^2 行目: 対になっていない \|/)]);
        expect(checkBodySyntax('^17歳')).toEqual([expect.stringMatching(/対になっていない \^/)]);
    });

    it('単独の 《 》 は通す（要件 05-5：本文中のリテラル文字として表示）', () => {
        expect(checkBodySyntax('一\n二《三\n四》')).toEqual([]);
    });

    it.each([
        ['閉じが 1 個', '《《傍点》'],
        ['閉じが無い', '《《傍点'],
        ['開きが 1 個', '《傍点》》'],
        ['開きが無い', '傍点》》'],
        ['中身が空', '《《》》'],
        ['閉じ忘れが次の傍点まで飲み込む', '《《傍点と言って《《刃》》'],
        ['閉じが 1 個のあとに正しい傍点', '《《傍点》と《《刃》》'],
        ['ルビの読みの閉じ忘れが次の傍点まで飲み込む', '|漢字《かんじ、と《《刃》》'],
        ['ルビの直後に傍点を密着（要件 05-5 で未対応）', '|親《《傍》》'],
    ])('傍点の書き損じ：%s（同じ行は 1 件）', (_name, line) => {
        expect(checkBodySyntax(`一\n${line}\n三`)).toEqual([expect.stringMatching(/^2 行目: 傍点 《《…》》 かルビの 《 》 の数が合わない/)]);
    });

    it('傍点が行をまたぐと、開きの行と閉じの行の両方を出す（要件 05-5：対象に改行は含められない）', () => {
        expect(checkBodySyntax('《《傍\n点》》')).toEqual([
            expect.stringMatching(/^1 行目: 傍点/),
            expect.stringMatching(/^2 行目: 傍点/),
        ]);
    });

    it('続けて書いた傍点・ルビのすぐ後ろの傍点・行の中の単独の 《 》 は通す', () => {
        expect(checkBodySyntax('《《あ》》《《い》》\n|基《もと》《《傍》》\n《用語》と言った')).toEqual([]);
    });

    it('縦中横が行をまたいでいる（はぐれた ^ が 2 個）', () => {
        expect(checkBodySyntax('一^二\n三^四')).toEqual([expect.stringMatching(/^1 行目: 縦中横 \^…\^ が行をまたいでいる/)]);
    });

    it('全角の ｜ のルビは 1 件だけ出す（《 》を二重に出さない）', () => {
        expect(checkBodySyntax('｜漢字《かんじ》')).toEqual([expect.stringMatching(/^1 行目: 全角の ｜ はルビにならない/)]);
    });

    it('タグをまたいだルビ・縦中横は対にならない（parser はタグで区切ってから読む）', () => {
        expect(checkBodySyntax('|漢字@@BG:a.avif@@《かんじ》')).toEqual([expect.stringMatching(/^1 行目: 対になっていない \|/)]);
        expect(checkBodySyntax('^1@@BG:a.avif@@7^')).toHaveLength(2);
    });

    it('タグの中の記号は本文の記号として数えない', () => {
        expect(checkBodySyntax('@@BG:a.avif@@\n|基《もと》')).toEqual([]);
    });
});
