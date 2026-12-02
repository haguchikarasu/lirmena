/*
 * core/required.ts
 * 責務: 「必ずあるはずの値」を取り出す。null・undefined なら、何が無かったかを名前に入れた例外を投げる。
 *       `el!`（null でないと決めつける）の代わりに使う。`!` は null でも黙って先へ進むので、落ちる場所が原因から遠くなり、
 *       落ちたときも「null の何かを読めない」としか分からない。ESLint の no-non-null-assertion がこれを弾く（plan 2026-12-02 の決定 22）。
 * export: required<T>(value: T | null | undefined, what: string): T
 * 依存: なし（document・要素に触らない。core 層）。どの層のモジュールからも読んでよい（.dependency-cruiser.cjs の allowed）
 */

// value が null・undefined でなければそのまま返す。そうなら `${what} が無い` の Error を投げる。
// what には、探した物が人に分かる名前を書く（例：'#idx-bm-row-tpl'、'目次の行のひな形'）。
// required<T>(value: T | null | undefined, what: string): T
export function required<T>(value: T | null | undefined, what: string): T {
    if (value === null || value === undefined) throw new Error(`${what} が無い`);
    return value;
}
