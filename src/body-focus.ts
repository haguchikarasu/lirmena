/*
 * body-focus.ts
 * 責務: 見えなくなった部品に残ったキーボードのフォーカスを、本文（#scene-content）へ移す（要件 08「Tab で止まるのは、
 *       いま画面に見えている部品だけ」「見えなくなった部品にフォーカスを残さない」）。
 *       開幕のボタン（opening.ts）・末尾のボタン（nav.ts）・読書点（tutorial.ts）の 3 か所が同じやり方で移すので、ここに 1 つ置く。
 * export: focusBody(): boolean … 本文へ移せたら true（本文がまだ描かれていない・器が無いときは false。何もしない）
 * 依存: なし（#scene-content の DOM だけ）。
 *
 * やり方（判断の理由）:
 *   - **blur() で外すだけにしない**：外したあとの次の Tab の起点はブラウザで違う（Chromium は外した要素の次、Firefox は外した
 *     要素そのもの、WebKit は文書の先頭）。本文へ移せば、どのブラウザでも次の Tab は本文の先（読書点）へ進む。
 *   - 本文は Tab の停止先にしない：移す間だけ tabindex="-1" を付け、フォーカスが離れたら外す（付けたままにすると、本文を
 *     クリックするたびに本文がフォーカスを取る）。
 *   - スクロールは動かさない（preventScroll）。本文の枠線は CSS が消している（_layout.css の #scene-content:focus）。
 */

// 本文（#scene-content）へフォーカスを移す。移せたら true。
// focusBody(): boolean
export function focusBody(): boolean {
    const body = document.getElementById('scene-content');
    if (!body || body.hidden) return false;
    if (!body.hasAttribute('tabindex')) {
        body.tabIndex = -1;
        body.addEventListener('blur', () => { body.removeAttribute('tabindex'); }, { once: true });
    }
    body.focus({ preventScroll: true });
    return document.activeElement === body;
}
