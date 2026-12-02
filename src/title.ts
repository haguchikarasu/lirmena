/*
 * title.ts
 * 責務: タイトルページ（contents/[ep2桁]-00.html）の制御。
 *       <body> の data-ep から自 ep を確定し、ep タイトル・背景画像・変更履歴を描画、
 *       3ボタン（本文を読む／戻る／目次に戻る）の遷移を結線する。
 * export: なし（エントリーポイント）
 * 依存: state.ts / loader.ts / bookmark.ts（「戻る」の終端スクロールフラグ受け渡しのみ）/ transition.ts（離脱・到着フェード）/ ruby.ts（ep タイトルのルビ展開）/
 *       core/record-hold（外部から開いたら保留を付ける。何も記録しないが「本文を読む」で素通りさせないため。要件 06-5）
 * 被依存: なし
 *
 * 画面（タイトルシェルに静的記述された DOM を querySelector で取得）:
 *   #title-screen            … 縦長フルスクリーンの器（初期 hidden、描画後に表示）
 *   #title-screen-ep-title   … ep タイトル（<h1>＝そのページの見出し。半角スペースがあれば最初のスペースで主題／副題に分割し、副題を <small> に入れて改行＋小さめ表示。改行・縮小の見た目は src/styles/_title.css 側）
 *   #btn-title-enter         … 本文を読む（<a>）→ 当 ep の先頭公開 sec 本文ページへ
 *   #btn-title-prev          … 前の話へ（<a>）→ 前 ep の最終 sec 本文ページの終端へ（ふつうのクリックで pendingScrollEnd を書く。
 *                               ep1 等は行き先が無い＝href を外し、role="link" aria-disabled="true" の無効なリンクにする）
 *   #btn-title-index         … 目次に戻る（<a href="../">。現在ページのクエリを引き継ぐため href を JS で上書き。HTML の href はフォールバック）
 *   #title-screen-changelog  … 変更履歴の器。行は子の #title-screen-changelog-list に描く（無ければ「更新履歴なし」）。
 *                               1 件以上あれば #title-screen-changelog-head（版種別スイッチ：物語の変更＝メジャー／表現の調整＝マイナー／誤字など＝パッチの
 *                               独立トグル・初期値メジャー＋マイナー・永続化しない）を出し、絞り込みで 0 件なら
 *                               #title-screen-changelog-empty を出す。版種別の判定 versionKind は core/changelog（目次と共有）
 *
 * 背景画像: {BASE_URL}vol[YY]/ep[XX]/{coverFile}（story.json のエピソード内 coverFile。省略時 title.avif）。存在しなければ CSS の黒背景にフォールバック。
 *   coverPositionX / coverPositionY（任意・例 "30%" / "left" / "top"）は CSS 変数 --cover-position-x / --cover-position-y に設定し、
 *   X は縦長画面・Y は横長画面のみ src/styles/_title.css 側で background-position に反映する。値の形は story-integrity (n) が保証する。
 *
 * 【ページ遷移】3 つとも <a href>。「本文を読む」「前の話へ」は、ふつうのクリックと Enter を transition.leave に回す（離脱フェード）。
 *         Ctrl・中クリックなどはブラウザに任せる（新しいタブ。約束は transition.ts 冒頭）。行き先は title.ts が実行時に入れる
 *         （雛形の <a> に href は無い）。「目次に戻る」はリンクのまま移る（href に現在ページのクエリを引き継ぐ）。
 *         _init 冒頭で transition.init() を呼び、シェル class="fading" を外して到着フェードインを起こす。
 */

// CSS はこのエントリが import する（Vite が本ページ用に <link>（ハッシュ名）を自動注入する）。
import './styles/index.css';

import * as state from './state';
import * as loader from './loader';
import * as bookmark from './bookmark';
import * as transition from './transition';
import { applyRuby } from './ruby';
import { versionKind, type VersionKind } from './core/changelog';
import * as recordHold from './core/record-hold';
import type { ChangelogEntry, StoryData } from './types';

const GITHUB_COMMIT_BASE = 'https://github.com/haguchikarasu/lirmena/commit/';

document.addEventListener('DOMContentLoaded', () => { void _init(); });

async function _init(): Promise<void> {
    // 到着フェードイン（シェルは class="fading" で読み込まれる）。await より前に外して黒から明ける。
    transition.init();

    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (recordHold.startsHold(document.referrer, location.origin, nav?.type ?? 'navigate')) recordHold.setHeld();

    const ep = _readEp();
    if (ep === null) {
        _showError('ページ情報が不正です。URLをご確認ください。');
        return;
    }

    let story: StoryData;
    try {
        story = await loader.loadStory();
    } catch {
        _showError('データの読み込みに失敗しました。ページを再読み込みしてください。');
        return;
    }

    state.init(story, { ep, sec: 0 });

    _renderTitle(ep);
    _wireButtons();

    let changelog: ChangelogEntry[] = [];
    try {
        changelog = await loader.fetchEpChangelog(ep);
    } catch {
        // 変更履歴が無い ep は「更新履歴なし」を表示する
    }
    _renderChangelog(changelog);

    const titleScreen = document.querySelector<HTMLElement>('#title-screen');
    if (titleScreen) titleScreen.hidden = false;
}

/** <body> の data-ep を読む。数値として解釈できなければ null */
function _readEp(): number | null {
    const epNum = Number(document.body.dataset.ep);
    return Number.isInteger(epNum) && epNum >= 1 ? epNum : null;
}

/** ep タイトルと背景画像を反映する */
function _renderTitle(ep: number): void {
    const titleEl = document.querySelector<HTMLElement>('#title-screen-ep-title');
    if (titleEl) {
        titleEl.replaceChildren();
        _renderEpTitleText(state.getEpTitle(ep) ?? '', titleEl);
    }

    const titleScreen = document.querySelector<HTMLElement>('#title-screen');
    if (titleScreen) {
        // 背景ファイル名は story.json のエピソード内 coverFile（省略時 title.avif）。
        // パスは public/vol[YY]/ep[XX]/{file} 構造（story.json のフォルダ再編に合わせ、vol は state から取得）。
        const episode = state.getEpisode(ep);
        const vol = state.getCurrentVolume();
        const file = episode?.coverFile ?? 'title.avif';
        const volStr = vol ? String(vol.volume).padStart(2, '0') : '01';
        const path = `${import.meta.env.BASE_URL}vol${volStr}/ep${String(ep).padStart(2, '0')}/${file}`;
        titleScreen.style.backgroundImage = `url('${path}')`;
        // 左右・上下位置は CSS 変数に流すのみ。どちらを効かせるかは src/styles/_title.css のメディアクエリが担う。
        if (episode?.coverPositionX) {
            titleScreen.style.setProperty('--cover-position-x', episode.coverPositionX);
        }
        if (episode?.coverPositionY) {
            titleScreen.style.setProperty('--cover-position-y', episode.coverPositionY);
        }
    }
}

/**
 * ep タイトル文字列を #title-screen-ep-title に描画する。
 * 半角スペースを含む場合は最初のスペースで「主題」「副題」に分け、主題はそのまま、副題（-前編- 等）を
 * <small> に入れる（改行＝block・縮小は src/styles/_title.css が担当）。スマホで副題が不自然な位置で折り返すのを防ぐ。
 * スペースが無ければ全体をそのまま展開する。ルビ（|漢字《かんじ》）は主題・副題の双方で applyRuby により展開する。
 * _renderEpTitleText(title: string, el: HTMLElement): void
 */
function _renderEpTitleText(title: string, el: HTMLElement): void {
    const sp = title.indexOf(' ');
    if (sp === -1) {
        applyRuby(title, el);
        return;
    }
    applyRuby(title.slice(0, sp), el);
    const sub = document.createElement('small');
    applyRuby(title.slice(sp + 1), sub);
    el.appendChild(sub);
}

/**
 * 遷移のリンクに行き先を入れ、ふつうのクリック（と Enter）を離脱フェードつきの遷移に差し替える。
 * 行き先が無ければ無効なリンクにする（href が無い <a> は役割を持たないので、role="link" と aria-disabled="true" で
 * 「無効なリンク」と伝える。Tab では止まらない）。before は移る直前に 1 回呼ぶ（新しいタブで開くときは呼ばない）。
 * _wireLink(a: HTMLAnchorElement, url: string | null, before?: () => void): void
 */
function _wireLink(a: HTMLAnchorElement, url: string | null, before?: () => void): void {
    transition.setLinkUrl(a, url);
    if (url === null) {
        a.setAttribute('role', 'link');
        a.setAttribute('aria-disabled', 'true');
        return;
    }
    a.addEventListener('click', (e) => {
        if (!transition.isPlainClick(e)) return;
        e.preventDefault();
        before?.();
        transition.leave(url);
    });
}

/** 3 つのリンクを結線する。「本文を読む」「前の話へ」は行き先と遷移を、「目次に戻る」は href へのクエリ引き継ぎを設定する */
function _wireButtons(): void {
    const enter = document.querySelector<HTMLAnchorElement>('#btn-title-enter');
    if (enter) _wireLink(enter, state.getTitleEnterUrl());

    const prev = document.querySelector<HTMLAnchorElement>('#btn-title-prev');
    if (prev) {
        const addr = state.getTitlePrevAddress();
        // 遷移先（前 ep 最終 sec）をロード時に終端へスクロールさせる（オートセーブ復元より優先）。
        _wireLink(prev, state.getTitlePrevUrl(), addr ? () => { bookmark.writePendingScrollEnd(addr.ep, addr.sec); } : undefined);
    }

    // 目次に戻る（<a href>）。現在ページのクエリ（例 ?dev）を引き継ぐため href を JS で上書きする。
    // HTML 側の href="../" は JS 前/無効時のフォールバック。
    const index = document.querySelector<HTMLAnchorElement>('#btn-title-index');
    if (index) index.href = state.indexUrl();
}



// 版種別スイッチで ON の種別。初期値はメジャー＋マイナーで、永続化しない（ページを開くたびにこの値へ戻る）。
const _changelogKinds = new Set<VersionKind>(['major', 'minor']);

/**
 * 変更履歴を描画する。JSON の記述順（新しい順は運用で担保）に全行を #title-screen-changelog-list へ描き、
 * 版種別スイッチで絞り込む。エントリが無ければ「更新履歴なし」を出し、スイッチ（header）は隠したまま。
 * バージョン番号を GitHub コミットへのリンクにする。
 * _renderChangelog(changelog: ChangelogEntry[]): void
 */
function _renderChangelog(changelog: ChangelogEntry[]): void {
    const area = document.querySelector<HTMLElement>('#title-screen-changelog-list');
    if (!area) return;

    if (changelog.length === 0) {
        area.replaceChildren(document.createTextNode('更新履歴なし'));
        return;
    }

    const rows = changelog.map(entry => {
        const row = document.createElement('p');
        row.className = 'changelog-entry';
        row.dataset.kind = versionKind(entry.version);

        const dateSpan = document.createElement('span');
        dateSpan.className = 'changelog-date';
        dateSpan.textContent = entry.date;

        const versionSpan = document.createElement('span');
        versionSpan.className = 'changelog-version';
        const link = document.createElement('a');
        link.href = `${GITHUB_COMMIT_BASE}${entry.sha}`;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = `v${entry.version}`;
        versionSpan.append(link);

        const changeSpan = document.createElement('span');
        changeSpan.className = 'changelog-change';
        changeSpan.textContent = entry.change;

        row.append(dateSpan, versionSpan, changeSpan);
        return row;
    });
    area.replaceChildren(...rows);

    const head = document.querySelector<HTMLElement>('#title-screen-changelog-head');
    if (head) head.hidden = false;
    _wireChangelogFilter();
    _applyChangelogFilter();
}

/**
 * 版種別フィルタを行に反映する。ON の種別に一致しない行を hidden にし、該当 0 件なら空表示を出す。
 * _applyChangelogFilter(): void
 */
function _applyChangelogFilter(): void {
    let shown = 0;
    document.querySelectorAll<HTMLElement>('#title-screen-changelog-list .changelog-entry').forEach(row => {
        const match = _changelogKinds.has(row.dataset.kind as VersionKind);
        row.hidden = !match;
        if (match) shown++;
    });
    const empty = document.querySelector<HTMLElement>('#title-screen-changelog-empty');
    if (empty) empty.hidden = shown > 0;
}

/**
 * 版種別スイッチ（チェックボックス。value が版種別）を結線する。_renderChangelog から 1 度だけ呼ばれる。
 * 初めに checked を _changelogKinds から書く＝再読み込みでブラウザが前のチェックを戻しても、初期値に戻る（選択は保存しない）。
 * _wireChangelogFilter(): void
 */
function _wireChangelogFilter(): void {
    document.querySelectorAll<HTMLInputElement>('#title-screen-changelog-filter input[type="checkbox"]').forEach(box => {
        const kind = box.value as VersionKind;
        box.checked = _changelogKinds.has(kind);
        box.addEventListener('change', () => {
            if (box.checked) _changelogKinds.add(kind); else _changelogKinds.delete(kind);
            _applyChangelogFilter();
        });
    });
}

/** エラーメッセージを #error-message に表示し、#title-screen を非表示にする */
function _showError(message: string): void {
    const errorEl = document.querySelector<HTMLElement>('#error-message');
    const titleScreen = document.querySelector<HTMLElement>('#title-screen');
    if (errorEl) {
        errorEl.textContent = message;
        errorEl.hidden = false;
    }
    if (titleScreen) titleScreen.hidden = true;
}
