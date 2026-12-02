/*
 * parser.ts
 * 責務: 本文テキスト → Scene[] 変換（背景遷移タグ分割・ルビ・縦中横の中間表現化）
 * export: TextNode, parse()
 * 依存: types.ts (import type のみ)・core/required（記法で必ず取れる部分を確かめる）
 *
 * TextNode の種別:
 *   { type: "text";     value: string }            平文
 *   { type: "ruby";     base: string; rt: string } |漢字《かんじ》
 *   { type: "emphasis"; value: string }            《《傍点対象》》（黒丸傍点・カクヨム互換）
 *   { type: "tcy";      value: string }            ^17^ （縦中横）
 *   { type: "br" }                                 段落区切り（\n 1つ）
 *   { type: "blank" }                              段落間空行（\n\n）
 *
 * Scene.content は TextNode[] として確定する。
 * types.ts 側は unknown のまま。renderer.ts は TextNode[] にキャストして使う。
 */

import type { Scene } from "./types";
import { required } from "./core/required";

export type TextNode =
  | { type: "text";     value: string }
  | { type: "ruby";     base: string; rt: string }
  | { type: "emphasis"; value: string }
  | { type: "tcy";      value: string }
  | { type: "br" }
  | { type: "blank" };

// 本文テキスト全体を受け取り Scene[] を返す
// - @@BG:file@@ でシーン分割・bgFile にファイル名のみ（パスなし）を格納
// - @@BG:file:キー=値[:キー=値…]@@ のシーンパラメータを解析する（第1トークン＝ファイル名固定、
//   第2トークン以降がキー付き・順不同・任意個。要件 05-1）
//     xpos → bgPositionX（"70%" の文字列＝object-position へ素通しするため。left/right は "0%"/"100%" に正規化）
//     ypos → bgPositionY（同上。top/bottom は "0%"/"100%" に正規化）
//     dim  → bgDim（0〜1 の number へ正規化＝bg.ts が加重平均の算術にかけるため）
//   いずれも 0〜100% にクランプ。不正な値（パーセント表記でない・軸の合わないキーワード xpos=top 等）・
//   未知のキーは無視して既定へフォールバックし、重複キーは最初の1つを採用する。キーなしの旧記法（:70%）は非対応
// - @@BG@@ は bgFile: null（黒背景のシーン）。パラメータは取らない（位置を決める画像がなく黒地では暗幕も見えない）
// - タグより前のテキストは bgFile: null の先頭シーンとして格納
// - lineCount は @@BG タグを除いた改行数
// - タグはそれ自身の行に書かれる前提。タグに隣接する改行（直前シーン末尾＝before・
//   当シーン先頭＝after）から「タグの行」を表す1つ分を取り除き、残りを後続シーン先頭の
//   改行としてまとめる。これによりタグを跨ぐ空行（\n\n）が blank ノードとして保持される
//   （分断して単独 br にすると空行が消えるため）
// parse(text: string): Scene[]
export function parse(text: string): Scene[] {
  const src = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  type TagInfo = { start: number; end: number; bgFile: string | null; bgPositionX?: string; bgPositionY?: string; bgDim?: number };
  const tags: TagInfo[] = [];
  const tagRe = /@@BG(?::([^@]+))?@@/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(src)) !== null) {
    let bgFile: string | null = null;
    let bgPositionX: string | undefined;
    let bgPositionY: string | undefined;
    let bgDim: number | undefined;
    if (m[1] !== undefined) {
      const [file = "", ...params] = m[1].split(":");   // split は必ず 1 つ以上返す
      bgFile = file.length > 0 ? file : null;
      // 黒背景シーンはパラメータを取らない（第1トークンが空＝ファイル名なし）
      if (bgFile !== null) {
        for (const param of params) {
          const eq = param.indexOf("=");
          if (eq <= 0) continue;                                  // "=" なし（旧記法 70%）・キー名が空
          const key = param.slice(0, eq).trim();
          const value = param.slice(eq + 1);
          // 不正な値は代入しない（undefined のまま＝既定）。よって不正値の後に同じキーの有効値があればそちらを拾う
          if (key === "xpos" && bgPositionX === undefined) bgPositionX = parsePosition(value, X_KEYWORDS) ?? undefined;
          else if (key === "ypos" && bgPositionY === undefined) bgPositionY = parsePosition(value, Y_KEYWORDS) ?? undefined;
          else if (key === "dim" && bgDim === undefined) {
            const pct = parsePercent(value);
            if (pct !== null) bgDim = pct / 100;
          }
          // 未知のキー・重複キー（2つ目以降）は無視する
        }
      }
    }
    tags.push({ start: m.index, end: m.index + m[0].length, bgFile, bgPositionX, bgPositionY, bgDim });
  }

  const segments: { bgFile: string | null; bgPositionX?: string; bgPositionY?: string; bgDim?: number; raw: string }[] = [];

  const firstTag = tags[0];
  if (firstTag === undefined) {
    segments.push({ bgFile: null, raw: src });
  } else {
    // 最初のタグより前にテキストがある場合のみ先頭シーンを追加
    if (firstTag.start > 0) {
      segments.push({ bgFile: null, raw: src.slice(0, firstTag.start) });
    }

    for (const [i, tag] of tags.entries()) {
      const end = tags[i + 1]?.start ?? src.length;   // 次のタグまで。最後のタグは本文の終わりまで
      let raw = src.slice(tag.end, end);

      // タグ前後に隣接する改行をまとめ、「タグの行」を表す1つ分だけ取り除く。
      // before（直前シーンの末尾改行）を直前シーンから剥がし、after（当シーン先頭改行）と
      // 合算して max(before+after-1, 0) 個を当シーン先頭に置き直す。これでタグを跨ぐ空行が
      // 同一シーン内の \n\n（blank）として残る。
      const after = (/^\n+/.exec(raw))?.[0].length ?? 0;
      const prev = segments[segments.length - 1];
      let before = 0;
      if (prev !== undefined) {
        before = (/\n+$/.exec(prev.raw))?.[0].length ?? 0;
        prev.raw = prev.raw.slice(0, prev.raw.length - before);
      }
      raw = "\n".repeat(Math.max(before + after - 1, 0)) + raw.slice(after);

      segments.push({ bgFile: tag.bgFile, bgPositionX: tag.bgPositionX, bgPositionY: tag.bgPositionY, bgDim: tag.bgDim, raw });
    }
  }

  return segments.map(({ bgFile, bgPositionX, bgPositionY, bgDim, raw }) => {
    const content = tokenize(raw);
    const lineCount = content.reduce((acc, n) => acc + (n.type === "br" ? 1 : n.type === "blank" ? 2 : 0), 0);
    return { bgFile, bgPositionX, bgPositionY, bgDim, lineCount, content };
  });
}

// 位置キーワード → パーセント。軸ごとに別表なので、軸の合わないキーワード（xpos=top 等）は引けず不正値になる。
// CSS の object-position でも left/top＝0%・right/bottom＝100%（＝描画範囲の端と画像の端を揃える）で同義。
// center は受けない（未指定と同じ＝書く必要がない。要件 05-1）
const X_KEYWORDS: Readonly<Record<string, number>> = { left: 0, right: 100 };
const Y_KEYWORDS: Readonly<Record<string, number>> = { top: 0, bottom: 100 };

// 位置パラメータ（xpos / ypos）の値を "N%" 文字列に正規化する。パーセント表記（0〜100 にクランプ）か、
// keywords に載っているキーワード（小文字のみ）を受ける。どちらでもなければ null（呼び出し側が既定へフォールバック）。
// parsePosition(raw: string, keywords: Readonly<Record<string, number>>): string | null
function parsePosition(raw: string, keywords: Readonly<Record<string, number>>): string | null {
  const word = raw.trim();
  const kw = Object.prototype.hasOwnProperty.call(keywords, word) ? keywords[word] : undefined;
  if (kw !== undefined) return `${kw}%`;
  const pct = parsePercent(word);
  return pct === null ? null : `${pct}%`;
}

// シーンパラメータの値（パーセント表記）を 0〜100 の数値に解析する。
// 表記が不正（% なし・数値でない・前後に余分な文字）なら null を返し、呼び出し側が既定へフォールバックする。
// 範囲外は 0〜100 にクランプする（著者の意図が明らかなので落とさない。落とすと既定へ戻り「まったく違う見た目」になる）。
// parsePercent(raw: string): number | null
function parsePercent(raw: string): number | null {
  const m = /^(-?\d+(?:\.\d+)?)%$/.exec(raw.trim());
  if (m === null) return null;
  return Math.min(100, Math.max(0, parseFloat(required(m[1], "パーセントの数値"))));
}

// raw テキストを TextNode[] に変換する
// - |base《rt》 → ruby ノード（先頭の | で識別。単一ギュメ）
// - 《《value》》 → emphasis ノード（傍点。二重ギュメ。| 不要）
// - ^value^ → tcy ノード
// - \n\n → blank ノード（段落間空行）
// - \n → br ノード（段落区切り）
// - 単独の 《 》 → text ノードへフォールバック（リテラル表示）
// - それ以外 → text ノード（隣接するものはマージ）
// tokenize(raw: string): TextNode[]
function tokenize(raw: string): TextNode[] {
  const nodes: TextNode[] = [];
  // 優先順: ruby → emphasis(《《》》) → tcy → blank(\n\n) → br(\n) → 平文バッチ → 単独の | ^ 《 》
  // 平文バッチから 《 》 を除外し、二重ギュメの傍点を平文より優先してマッチする（ruby・傍点・リテラルの曖昧性解消）
  const re = /\|([^《\n]+)《([^》\n]+)》|《《([^》\n]+)》》|\^([^^]+)\^|\n\n|\n|[^|^《》\n]+|[|^《》]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    if (m[1] !== undefined) {
      nodes.push({ type: "ruby", base: m[1], rt: required(m[2], "ルビの読み") });   // 親文字が取れたら読みも必ずある
    } else if (m[3] !== undefined) {
      nodes.push({ type: "emphasis", value: m[3] });
    } else if (m[4] !== undefined) {
      nodes.push({ type: "tcy", value: m[4] });
    } else if (m[0] === "\n\n") {
      nodes.push({ type: "blank" });
    } else if (m[0] === "\n") {
      nodes.push({ type: "br" });
    } else {
      // 平文：直前の text ノードにマージして隣接ノードを減らす
      const last = nodes[nodes.length - 1];
      if (last?.type === "text") {
        last.value += m[0];
      } else {
        nodes.push({ type: "text", value: m[0] });
      }
    }
  }
  return nodes;
}
