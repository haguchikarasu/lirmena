/*
 * core/scroll-intent.ts
 * 責務: 入力の出来事が「読者が自分で横に動かし始めた」ことを表すかの判定（純関数）。
 *       目次の表紙ギャラリー（index.ts）は、押した送りの行き先を、読者が自分で横に動かし始めたら捨てる。
 *       絵の上で縦にホイールを回しただけ・マウスで押しただけでは捨てない（design/modules/index.md の表紙ギャラリーの節）。
 * export: pointerMeansScroll(pointerType: string): boolean
 *         wheelMeansHorizontal(e: { deltaX: number; deltaY: number; shiftKey: boolean }): boolean
 * 依存: なし（document・要素に触らない。core 層）
 *
 * touchstart は常に「動かし始めた」なので、ここには判定を置かない（呼び出し側がそのまま捨てる）。
 */

// pointerdown が横に動かす意図を表すか。指・ペンは押したまま滑らせて動かせるので true。
// マウスのクリックではスクロールしない（押してもギャラリーは動かない）ので false。
// pointerMeansScroll(pointerType: string): boolean
export function pointerMeansScroll(pointerType: string): boolean {
    return pointerType !== 'mouse';
}

// wheel が横に動かす意図を表すか。横の量（deltaX）が縦より大きいか、Shift つき（多くのブラウザで縦のホイールを
// 横に読み替える）なら true。縦のホイールだけなら false（ページを縦に送りたいだけで、ギャラリーは動かさない）。
// wheelMeansHorizontal(e: { deltaX: number; deltaY: number; shiftKey: boolean }): boolean
export function wheelMeansHorizontal(e: { deltaX: number; deltaY: number; shiftKey: boolean }): boolean {
    return Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
}
