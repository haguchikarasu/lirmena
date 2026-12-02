/*
 * parser.test.ts
 * 対象: parser.ts の傍点（《《…》》）パースと、ルビ・傍点・リテラルの曖昧性解消。
 * 期待値の出典: design/requirements/05-5-bouten.md ／ design/modules/parser.md（判断理由と落とし穴）。
 *   - 《《対象》》 → emphasis（| 不要・二重ギュメ）
 *   - |親文字《ルビ》 → ruby（先頭 | 必須・単一ギュメ）
 *   - 単独の 《 》 → 本文中のリテラル文字（text へフォールバック）
 *   - 平文の取り込みから 《 を除外し、二重ギュメの傍点を平文より優先してマッチする
 * tokenize は非公開のため、@@BG@@ タグなしの parse()（＝単一シーン）の content を検証する。
 */

import { describe, it, expect } from "vitest";
import { parse, type TextNode } from "./parser";
import { required } from "./core/required";

// @@BG タグを含まない本文を tokenize 結果（TextNode[]）に変換する
function nodesOf(text: string): TextNode[] {
  const scenes = parse(text);
  expect(scenes).toHaveLength(1);
  return required(scenes[0], 'シーン 0').content as TextNode[];
}

// 背景遷移タグ1つだけの本文を parse し、そのタグが作るシーンを返す
function sceneOf(tag: string) {
  const scenes = parse(`${tag}\n本文`);
  expect(scenes).toHaveLength(1);
  return required(scenes[0], 'シーン 0');
}

describe("parser 傍点（emphasis）", () => {
  it("《《対象》》 を emphasis ノードにする", () => {
    expect(nodesOf("《《対象》》")).toEqual([{ type: "emphasis", value: "対象" }]);
  });

  it("前後の平文と傍点を分離する（平文から 《 を除外）", () => {
    expect(nodesOf("前《《強調》》後")).toEqual([
      { type: "text", value: "前" },
      { type: "emphasis", value: "強調" },
      { type: "text", value: "後" },
    ]);
  });

  it("ルビ（|親文字《ルビ》）は傍点ではなく ruby になる", () => {
    expect(nodesOf("|親文字《ルビ》")).toEqual([
      { type: "ruby", base: "親文字", rt: "ルビ" },
    ]);
  });

  it("同一行のルビと傍点を両立させる", () => {
    expect(nodesOf("|光輝《リルム》の《《刃》》")).toEqual([
      { type: "ruby", base: "光輝", rt: "リルム" },
      { type: "text", value: "の" },
      { type: "emphasis", value: "刃" },
    ]);
  });

  it("単独の 《 はリテラル文字として平文に取り込む", () => {
    expect(nodesOf("あ《い")).toEqual([{ type: "text", value: "あ《い" }]);
  });

  it("単独の 》 はリテラル文字として平文に取り込む", () => {
    expect(nodesOf("あ》い")).toEqual([{ type: "text", value: "あ》い" }]);
  });

  it("閉じていない二重ギュメはリテラルにフォールバックする", () => {
    expect(nodesOf("《《未閉じ")).toEqual([{ type: "text", value: "《《未閉じ" }]);
  });

  it("傍点は行数（lineCount）に算入しない", () => {
    const scenes = parse("《《あ》》\n《《い》》");
    expect(required(scenes[0], 'シーン 0').lineCount).toBe(1); // \n 1つ分のみ
  });
});

describe("parser @@BG@@ 境界の改行（タグを跨ぐ空行）", () => {
  // 期待値の出典: parser.ts IF コメント「タグの行を表す1つ分を取り除き残りを後続シーン先頭にまとめる」。
  //   タグは本文中どこにでも書け（改行非依存）、跨ぐ空行は blank として保持されねばならない。

  it("タグ直後の空行1つは後続シーン先頭の blank として残る（バグ回帰）", () => {
    const scenes = parse("本文1\n@@BG@@\n\n本文2");
    expect(scenes).toHaveLength(2);
    // 直前シーンは末尾の改行を持ち越さず本文のみ
    expect(required(scenes[0], 'シーン 0').content as TextNode[]).toEqual([{ type: "text", value: "本文1" }]);
    // before(1)+after(2)-1 = 2 本の改行 → blank（空行）として後続シーン先頭に残る
    expect(required(scenes[1], 'シーン 1').content as TextNode[]).toEqual([
      { type: "blank" },
      { type: "text", value: "本文2" },
    ]);
  });

  it("空行なし（タグの行のみ）は単独の br になり空行を作らない", () => {
    const scenes = parse("本文1\n@@BG@@\n本文2");
    expect(scenes).toHaveLength(2);
    expect(required(scenes[0], 'シーン 0').content as TextNode[]).toEqual([{ type: "text", value: "本文1" }]);
    // before(1)+after(1)-1 = 1 本 → br（空行ではない）
    expect(required(scenes[1], 'シーン 1').content as TextNode[]).toEqual([
      { type: "br" },
      { type: "text", value: "本文2" },
    ]);
  });

  it("行中のタグ（前後に改行なし）は空行を生まずインライン分割する", () => {
    const scenes = parse("本文1@@BG@@本文2");
    expect(scenes).toHaveLength(2);
    expect(required(scenes[0], 'シーン 0').content as TextNode[]).toEqual([{ type: "text", value: "本文1" }]);
    expect(required(scenes[1], 'シーン 1').content as TextNode[]).toEqual([{ type: "text", value: "本文2" }]);
  });

  it("跨ぎ空行があってもシーン全体の総改行数（lineCount 合計）は保存される", () => {
    const withBlank = parse("本文1\n@@BG@@\n\n本文2");
    const sum = withBlank.reduce((a, s) => a + s.lineCount, 0);
    expect(sum).toBe(2); // blank = 2（= もとの n1 + n3 相当）
  });
});

describe("parser @@BG@@ タグのシーンパラメータ（キー=値）", () => {
  // 期待値の出典: design/requirements/05-1-tags.md「シーンパラメータ（キー=値）」節。
  //   第1トークン＝ファイル名固定、第2トークン以降が キー=値（: 区切り・順不同・任意個）。
  //   値はパーセント表記（xpos は left/right、ypos は top/bottom も可）・0〜100% にクランプ・未知のキーは無視・
  //   重複キーは先勝ち・旧記法は非対応。

  it("パラメータなしはファイル名だけを取り、両フィールドとも未指定", () => {
    const s = sceneOf("@@BG:a.avif@@");
    expect(s.bgFile).toBe("a.avif");
    expect(s.bgPositionX).toBeUndefined();
    expect(s.bgPositionY).toBeUndefined();
    expect(s.bgDim).toBeUndefined();
  });

  it("xpos は % 込みの文字列で格納する（object-position へ素通しするため）", () => {
    expect(sceneOf("@@BG:a.avif:xpos=70%@@").bgPositionX).toBe("70%");
  });

  it("dim は 0〜1 の number へ正規化する", () => {
    expect(sceneOf("@@BG:a.avif:dim=35%@@").bgDim).toBeCloseTo(0.35);
  });

  it("並び順は結果に影響しない（順不同）", () => {
    const a = sceneOf("@@BG:a.avif:xpos=70%:dim=35%@@");
    const b = sceneOf("@@BG:a.avif:dim=35%:xpos=70%@@");
    expect(a.bgPositionX).toBe(b.bgPositionX);
    expect(a.bgDim).toBe(b.bgDim);
    expect(a.bgPositionX).toBe("70%");
    expect(a.bgDim).toBeCloseTo(0.35);
  });

  it("dim=0% は 0 として保持される（falsy で欠落しない）", () => {
    expect(sceneOf("@@BG:a.avif:dim=0%@@").bgDim).toBe(0);
  });

  it("dim=100% は 1（真っ黒）", () => {
    expect(sceneOf("@@BG:a.avif:dim=100%@@").bgDim).toBe(1);
  });

  it("0〜100% の範囲外はクランプする（既定へ落とさない）", () => {
    expect(sceneOf("@@BG:a.avif:dim=150%@@").bgDim).toBe(1);
    expect(sceneOf("@@BG:a.avif:dim=-20%@@").bgDim).toBe(0);
    expect(sceneOf("@@BG:a.avif:xpos=120%@@").bgPositionX).toBe("100%");
  });

  it("小数のパーセントを受け付ける", () => {
    expect(sceneOf("@@BG:a.avif:dim=12.5%@@").bgDim).toBeCloseTo(0.125);
  });

  it("パーセント表記でない値は無視する（% なし・数値でない）", () => {
    expect(sceneOf("@@BG:a.avif:dim=35@@").bgDim).toBeUndefined();
    expect(sceneOf("@@BG:a.avif:dim=abc%@@").bgDim).toBeUndefined();
    expect(sceneOf("@@BG:a.avif:xpos=70px@@").bgPositionX).toBeUndefined();
  });

  it("未知のキーは無視し、他のキーには影響しない", () => {
    const s = sceneOf("@@BG:a.avif:foo=1%:dim=20%@@");
    expect(s.bgDim).toBeCloseTo(0.2);
    expect(s.bgPositionX).toBeUndefined();
  });

  it("同じキーが複数あるときは最初の1つを採用する（先勝ち）", () => {
    expect(sceneOf("@@BG:a.avif:dim=20%:dim=80%@@").bgDim).toBeCloseTo(0.2);
  });

  it("キーなしの旧記法（:70%）は非対応＝無視される", () => {
    const s = sceneOf("@@BG:a.avif:70%@@");
    expect(s.bgFile).toBe("a.avif");
    expect(s.bgPositionX).toBeUndefined();
  });

  it("黒背景シーン（@@BG@@）はパラメータを取らない", () => {
    const plain = sceneOf("@@BG@@");
    expect(plain.bgFile).toBeNull();
    expect(plain.bgPositionX).toBeUndefined();
    expect(plain.bgDim).toBeUndefined();
    // ファイル名スロットを空にしてパラメータだけ書いても取らない
    const empty = sceneOf("@@BG::dim=20%@@");
    expect(empty.bgFile).toBeNull();
    expect(empty.bgDim).toBeUndefined();
  });

  it("ypos は % 込みの文字列で格納し、0〜100% にクランプする", () => {
    expect(sceneOf("@@BG:a.avif:ypos=30%@@").bgPositionY).toBe("30%");
    expect(sceneOf("@@BG:a.avif:ypos=-5%@@").bgPositionY).toBe("0%");
    expect(sceneOf("@@BG:a.avif:ypos=30px@@").bgPositionY).toBeUndefined();
  });

  it("xpos は left/right を 0%/100% に正規化する（画像の左端/右端を描画範囲の端に揃える）", () => {
    expect(sceneOf("@@BG:a.avif:xpos=left@@").bgPositionX).toBe("0%");
    expect(sceneOf("@@BG:a.avif:xpos=right@@").bgPositionX).toBe("100%");
  });

  it("ypos は top/bottom を 0%/100% に正規化する（画像の上端/下端を描画範囲の端に揃える）", () => {
    expect(sceneOf("@@BG:a.avif:ypos=top@@").bgPositionY).toBe("0%");
    expect(sceneOf("@@BG:a.avif:ypos=bottom@@").bgPositionY).toBe("100%");
  });

  it("軸の合わないキーワードは無視する（xpos=top/bottom・ypos=left/right）", () => {
    expect(sceneOf("@@BG:a.avif:xpos=top@@").bgPositionX).toBeUndefined();
    expect(sceneOf("@@BG:a.avif:xpos=bottom@@").bgPositionX).toBeUndefined();
    expect(sceneOf("@@BG:a.avif:ypos=left@@").bgPositionY).toBeUndefined();
    expect(sceneOf("@@BG:a.avif:ypos=right@@").bgPositionY).toBeUndefined();
  });

  it("center・大文字・dim へのキーワードは受けない", () => {
    expect(sceneOf("@@BG:a.avif:xpos=center@@").bgPositionX).toBeUndefined();
    expect(sceneOf("@@BG:a.avif:ypos=Top@@").bgPositionY).toBeUndefined();
    expect(sceneOf("@@BG:a.avif:dim=top@@").bgDim).toBeUndefined();
    // Object.prototype のプロパティ名をキーワード表から引かない
    expect(sceneOf("@@BG:a.avif:xpos=constructor@@").bgPositionX).toBeUndefined();
  });

  it("xpos と ypos は独立に持てる（順不同）", () => {
    const s = sceneOf("@@BG:a.avif:ypos=bottom:dim=20%:xpos=30%@@");
    expect(s.bgPositionX).toBe("30%");
    expect(s.bgPositionY).toBe("100%");
    expect(s.bgDim).toBeCloseTo(0.2);
  });

  it("パラメータの有無はシーン分割に影響しない（第1トークン＝ファイル名固定）", () => {
    const scenes = parse("@@BG:a.avif:xpos=70%:dim=35%@@\n本文1\n@@BG:b.avif@@\n本文2");
    expect(scenes).toHaveLength(2);
    expect(scenes.map(s => s.bgFile)).toEqual(["a.avif", "b.avif"]);
  });
});
