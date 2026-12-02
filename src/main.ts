/*
 * main.ts
 * 【責務】本文ページ（contents/[ep2桁]-[sec2桁].html）／巻末あとがきページ（contents/vol[XX]-afterword.html）の
 *         起動・初期化・オーケストレーション。<body> の data-ep / data-sec / data-vol / data-kind から自ページを
 *         確定し、本文モードでは全シーンを連続レイアウトで一括描画、あとがきモードでは本文シェルを流用して
 *         あとがき本文（stub 段落）を描画する。ページ境界の移動は nav.ts が location.href で行う。
 * 【IF】export なし（エントリーポイント）
 * 【依存】
 *   loader   : loadStory(): Promise<StoryData>
 *              fetchCharacters(): Promise<CharactersData>
 *              loadText(ep, sec): Promise<string>
 *              loadAfterwordText(vol): Promise<string>
 *   parser   : parse(text: string): Scene[]
 *   state    : init(story: StoryData, address: SecAddress): void
 *              initAfterword(story: StoryData, vol: number): void
 *              isPublished など（責務は state.ts 冒頭コメント参照）
 *   renderer : renderScenes(scenes: Scene[]): void
 *   bg       : init(layers: BgLayerSpec[], source: BgSource): void
 *              subscribe(cb: (n: ScrollNotification) => void): void
 *   reader   : init(address: SecAddress): void / handleScroll(n: ScrollNotification): void / handleScrollEnd(): void
 *   nav      : init() / initAfterword(vol) / update() / updateAfterword() / arm() / resetReadDetection()
 *   transition: init(): void（到着フェードイン起動。シェル class="fading" を外す）
 *   menu     : init(characters: CharactersData): void
 *   feedback : init(): void（本文末の Ｘ共有／マシュマロ両ボタンに URL を載せ hidden 解除）
 *   settings : init(callbacks): void / getSettings(): Settings
 *   device   : init(callbacks?: { onDeviceChange?: (d: 'pc' | 'sp') => void }): void
 *   tutorial : init(): void / openIfFirstVisit(): boolean（初回ガイドは init では出ない。順序はここが決める）
 *              showAnchorChange(): void（設定のスライダーで読書点が変わったとき。settings の onReadingAnchorChange から）
 *   firstrun : init(callbacks: { onDone: () => void }): void（初回の読み方選択。出す/出さないに関わらず onDone を1回呼ぶ）
 *   opening  : init(): void / update(progress: number): void
 *   pan      : init(): void
 *   immersive: init(): void
 *   keyscroll: init(): void
 *   bookmark : init() / setAutoRecordSuppressed / recordReached / recordReachedAfterword / hasRead / etc.
 *   suppression: isFrontier（このページは最前線か。純関数）
 *   core/record-hold: isHeld / setHeld / clearHeld / startsHold / isExternalReferrer（タブの保留。要件 06-5）
 *   ui/hold-badge: init / setVisible（記録を止めているときの札）
 *   volumes  : computeStoryStage(read, story): StoryStage（本文 sec キーのみで判定・あとがきキー vol[XX]-af は除外）
 *              canWriteAutoSave(ep, sec, read, story): boolean
 *   analytics: send(settings, storyStage, read, reached, episodes): void
 * 【被依存】なし
 * 【注意】あとがきは物語の線形の外にある。到達・読了の印は常に記録するが、札を出さず、位置も保存しない
 *         （理由は要件 06-5-bookmark.md「あとがき（vol[XX]-af）のキー」）。
 */

import './styles/index.css';

import * as axis from './axis';
import * as device from './device';
import * as state from './state';
import * as renderer from './renderer';
import * as bg from './bg';
import * as reader from './reader';
import * as nav from './nav';
import * as transition from './transition';
import * as menu from './menu';
import * as settings from './settings';
import * as tutorial from './tutorial';
import * as firstrun from './firstrun';
import * as opening from './opening';
import * as pan from './pan';
import * as immersive from './immersive';
import * as keyscroll from './keyscroll';
import * as bookmark from './bookmark';
import * as loader from './loader';
import * as parser from './parser';
import * as feedback from './feedback';
import * as analytics from './analytics';
import { canWriteAutoSave, computeStoryStage, type StoryStage } from './volumes';
import { isFrontier } from './suppression';
import * as recordHold from './core/record-hold';
import { required } from './core/required';
import * as holdBadge from './ui/hold-badge';
import type { Scene, BgLayerSpec, EpisodesData, CharactersData, StoryData, SecAddress } from './types';

const WHEEL_SCROLL_MULTIPLIER = 1;

// _readAddress の返り値。本文モードは data-ep / data-sec、あとがきモードは data-vol / data-kind="afterword" から得る。
type PageAddressLocal =
    | { kind: 'sec'; ep: number; sec: number }
    | { kind: 'afterword'; vol: number };

document.addEventListener('DOMContentLoaded', () => { void _init(); });

async function _init(): Promise<void> {
    try {
        await _bootstrap();
    } catch (err) {
        console.error('[main] 初期化中に想定外の例外が発生しました。フォールバック表示します。', err);
        _showError('ページの表示中に問題が発生しました。お手数ですが再読み込みしてください。');
    }
}

/**
 * 初期化シーケンス本体。address の kind で本文モード（_bootstrapSec）／あとがきモード（_bootstrapAfterword）に分岐する。
 * transition.init と _readAddress / loader.loadStory は共通処理としてラッパー側で行い、分岐先にはロード済みの
 * story と address を渡す（両モードで再取得しない）。
 */
async function _bootstrap(): Promise<void> {
    transition.init();

    const address = _readAddress();
    if (!address) {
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

    if (address.kind === 'afterword') {
        await _bootstrapAfterword(story, address.vol);
    } else {
        await _bootstrapSec(story, address.ep, address.sec);
    }
}

/**
 * 本文モードの初期化シーケンス。
 *   1. 平坦化 Episode[] から自 sec の存在／公開検証
 *   2. state.init(story, { ep, sec }) で現在位置を確定
 *   3. characters.json と本文 txt を取得・パース（vol 情報は story から派生）
 *   4-11. wheel/pan/immersive → settings/device/bookmark → stage 算出＋analytics → 記録の判定（保留）→
 *         nav/menu/feedback → renderScenes/bg.init → 初期スクロール復元 → tutorial/opening/nav.update →
 *         reader.init/bg.subscribe/scrollend の結線 → arm → loading 非表示
 */
async function _bootstrapSec(story: StoryData, ep: number, sec: number): Promise<void> {
    const data: EpisodesData = story.flatMap(v => v.episodes);
    const episode = data.find(e => e.id === ep);
    const section = episode?.sections.find(s => s.id === sec);
    if (!section) {
        _showError('ページが見つかりません。');
        return;
    }
    if (!section.published) {
        _showError('このページはまだ公開されていません。');
        return;
    }

    state.init(story, { ep, sec });

    let charactersData: CharactersData;
    try {
        charactersData = await loader.fetchCharacters();
    } catch {
        _showError('データの読み込みに失敗しました。ページを再読み込みしてください。');
        return;
    }

    let scenes: Scene[];
    try {
        scenes = parser.parse(await loader.loadText(ep, sec));
    } catch {
        _showError('本文の読み込みに失敗しました。ページを再読み込みしてください。');
        return;
    }

    const mainContainer = _initMainContainer();

    settings.init({
        onClearBookmarks: () => { bookmark.clearAllBookmarks(); },   // 手動の栞だけ（core/storage）
        onClearReached: () => { bookmark.clearReached(); },
        onClearRead: () => { bookmark.clearRead(); },                // 読破とオートセーブ（core/storage）
        onWritingModeChange: () => { _onWritingModeChange(mainContainer); },
        onReadingAnchorChange: () => { tutorial.showAnchorChange(); },   // 設定のスライダー：マーカー・背景・線
    });
    device.init({ onDeviceChange: () => { _onDeviceChange(mainContainer); } });
    bookmark.init();

    const read = bookmark.getRead();
    const reached = bookmark.getReached();
    const storyStage = computeStoryStage(read, story);
    document.documentElement.dataset.storyStage = String(storyStage);
    // 次回ロード時の FOUC 回避用にキャッシュ。reader.html / title.html / index.html の早期 <script> が
    // 起動前に読み取り <html data-story-stage> を先付けし、目次は表紙も先付ける。
    _cacheStageForToc(storyStage);
    // **stage が上がるのはこのページを読み終えた瞬間**（nav がスクロール到達を見て bookmark.recordRead を
    // 呼ぶ）で、上のロード時計算より後になる。離脱時にもう一度計算し直さないと、次に目次へ戻ったときに
    // 1 段古い表紙・キーカラーが一瞬見える（＝ちらつき修正が肝心の場面で効かない）。ページ遷移は
    // location.href によるフルリロードなので pagehide は必ず走り、localStorage は同期 API なので
    // ハンドラ内で書き終わる。
    window.addEventListener('pagehide', () => {
        _cacheStageForToc(computeStoryStage(bookmark.getRead(), story));
    });
    analytics.send(settings.getSettings(), storyStage, read, reached, data);

    holdBadge.init();
    _applySecRecording(story, ep, sec, { mayStartHold: true });
    // bfcache から復帰すると DOM もメモリも古いまま（目次を開いて保留が解除されていても札が残り、到達も付かない）。
    // 記録を読み直して判定し直す。referrer は元のままなので新たに保留は付けない（要件 06-5）。
    window.addEventListener('pageshow', (e) => {
        if (!e.persisted) return;
        bookmark.init();
        _applySecRecording(story, ep, sec, { mayStartHold: false });
        nav.resetReadDetection();
    });

    // 読了を記録した瞬間に stage を計算し直して目次向けキャッシュを更新する。**stage が上がるのは
    // ここだけ**で、pagehide 頼みだと「モバイルで OS に終了された」「目次を別タブで開いた」ときに
    // 更新されず、次の目次で 1 段古い表紙が一瞬見える（Codex code レビュー 2026-09-09）。
    nav.init({
        onReadRecorded: () => { _cacheStageForToc(computeStoryStage(bookmark.getRead(), story)); },
    });
    menu.init(charactersData);
    feedback.init();

    renderer.renderScenes(scenes);
    const currentVol = state.getCurrentVolume()?.volume ?? 1;
    bg.init(_toBgLayerSpecs(scenes), { kind: 'ep', vol: currentVol, ep });

    _restoreInitialScroll(mainContainer, { ep, sec });

    tutorial.init();
    opening.init();
    nav.update();

    reader.init({ ep, sec });
    bg.subscribe(reader.handleScroll);
    _wireScrollEnd(mainContainer);

    requestAnimationFrame(() => requestAnimationFrame(() => { nav.arm(); }));

    const loadingEl = document.querySelector<HTMLElement>('#loading');
    if (loadingEl) loadingEl.hidden = true;

    _initFirstRun();
}

/**
 * 初回導線：読み方の選択（firstrun）→ 閉じたら読書点チュートリアル（tutorial）。
 * onDone は「出す条件を満たさなかった」場合も呼ばれるので、呼び出し側に分岐は要らない。
 *
 * **呼ぶ位置に 2 つの制約がある**（本文モード・あとがきモードとも bootstrap の末尾に置く理由）：
 *   1. bg.subscribe() より後。reader.init() が _lastRatio を 0 に戻し、埋まるのは bg.subscribe() が
 *      登録直後に同期で走らせる _emit → reader.handleScroll の 1 回目。それより前にプリセットが適用されると
 *      onWritingModeChange が ratio=0 で復元して**本文先頭へ飛ぶ**（オートセーブで途中から開いた読者が
 *      「書籍風」を押した瞬間に場所を失う）。
 *   2. tutorial.init() より後。onDone が呼ぶ tutorial.openIfFirstVisit() は、init() が器を組み立てた後でないと
 *      何も開かない。
 */
function _initFirstRun(): void {
    firstrun.init({ onDone: () => { tutorial.openIfFirstVisit(); } });
}

/**
 * あとがきモードの初期化シーケンス。本文シェル（reader.html）を流用しつつ、本文の代わりに
 * あとがき本文（public/vol[XX]/txt/vol[XX]-afterword.txt）をパースして描画する。
 * あとがきは物語の線形の外にあり、位置を保存しない。「戻る」は自 vol の巻末公開 sec へ、
 * 「次へ」は次巻タイトルページへ遷移する（nav 側でモード分岐）。
 * 到達・読了の印は常に記録する（印は目次の表示にしか使わない。理由は要件 06-5-bookmark.md）。
 */
async function _bootstrapAfterword(story: StoryData, vol: number): Promise<void> {
    const target = story.find(v => v.volume === vol);
    if (!target) {
        _showError('ページが見つかりません。');
        return;
    }
    if (target.afterword?.published !== true) {
        _showError('このページはまだ公開されていません。');
        return;
    }

    state.initAfterword(story, vol);

    let charactersData: CharactersData;
    try {
        charactersData = await loader.fetchCharacters();
    } catch {
        _showError('データの読み込みに失敗しました。ページを再読み込みしてください。');
        return;
    }

    let scenes: Scene[];
    try {
        scenes = parser.parse(await loader.loadAfterwordText(vol));
    } catch {
        _showError('本文の読み込みに失敗しました。ページを再読み込みしてください。');
        return;
    }

    const mainContainer = _initMainContainer();

    settings.init({
        onClearBookmarks: () => { bookmark.clearAllBookmarks(); },   // 手動の栞だけ（core/storage）
        onClearReached: () => { bookmark.clearReached(); },
        onClearRead: () => { bookmark.clearRead(); },                // 読破とオートセーブ（core/storage）
        onWritingModeChange: () => { _onWritingModeChange(mainContainer); },
        onReadingAnchorChange: () => { tutorial.showAnchorChange(); },   // 設定のスライダー：マーカー・背景・線
    });
    device.init({ onDeviceChange: () => { _onDeviceChange(mainContainer); } });
    bookmark.init();

    const read = bookmark.getRead();
    const reached = bookmark.getReached();
    const storyStage = computeStoryStage(read, story);
    document.documentElement.dataset.storyStage = String(storyStage);
    // 次回ロード時の FOUC 回避用にキャッシュ（本文モード側と同処理）。あとがきキー vol[XX]-af は
    // stage 判定に影響しない（要件 06-5）ので、本文モードのような離脱時の再計算は要らない。
    _cacheStageForToc(storyStage);
    // analytics は本文 Episode[] を渡す（あとがきキー vol[XX]-af は buildSecOrderIndex に含まれない＝
    // read_ratio 分母に影響しない・furthest_position は本文 sec のみで算出される既存動作を維持）。
    analytics.send(settings.getSettings(), storyStage, read, reached, story.flatMap(v => v.episodes));

    // 印は保留の有無に関わらず記録する（札も出さず、解除もしない）。外部から開けば保留は付ける＝前後へ移った先の本文を抑止する。
    if (recordHold.startsHold(document.referrer, location.origin, _navigationType())) recordHold.setHeld();
    bookmark.setAutoRecordSuppressed({ reachedRead: false, autoSave: true });
    bookmark.recordReachedAfterword(vol);

    nav.initAfterword(vol);
    menu.init(charactersData);
    feedback.init();

    renderer.renderScenes(scenes);
    // あとがきモードでも @@BG@@ が使える。画像 URL は BgSource で分岐し、あとがきは public/vol[XX]/{ファイル名} 直下から解決する
    // （ep/img/ フォルダを切らず vol 直下に置く。要件 06-3 / 03）。
    bg.init(_toBgLayerSpecs(scenes), { kind: 'afterword', vol });

    _restoreInitialScrollAfterword(mainContainer);

    tutorial.init();
    opening.init();
    nav.updateAfterword();

    // reader.init は本文用 SecAddress を受けるが、あとがきモードでは reader 内部の handleScroll が
    // state.getMode() を見てオートセーブを書かないため、ep/sec=0 のダミーを渡してよい。
    reader.init({ ep: 0, sec: 0 });
    bg.subscribe(reader.handleScroll);
    _wireScrollEnd(mainContainer);

    requestAnimationFrame(() => requestAnimationFrame(() => { nav.arm(); }));

    const loadingEl = document.querySelector<HTMLElement>('#loading');
    if (loadingEl) loadingEl.hidden = true;

    // あとがきも本文シェル（reader.html）を流用する読書ページなので、本文モードと同じ初回導線を通す。
    // ここに置かないと、あとがきに直リンクで入った読者だけ「書字方向が未確定のままチュートリアルの図解が
    // 出る」状態が残る。フラグは本文モードと共有なので二重には出ない。
    _initFirstRun();
}

/**
 * このページで記録するかを決めて設定する（要件 06-5。本文モード）。全部記録するか、全部しないか。
 *   最前線 → 保留を解除して記録する
 *   最前線でない → 外部から開いたなら保留を付ける。保留中なら記録せず札を出す
 * オートセーブだけはさらに、最大読破位置以前のページでは書かない（読み返し）。
 * _applySecRecording(story: StoryData, ep: number, sec: number, opts: { mayStartHold: boolean }): void
 */
function _applySecRecording(story: StoryData, ep: number, sec: number, opts: { mayStartHold: boolean }): void {
    const read = bookmark.getRead();
    let held = recordHold.isHeld();
    if (isFrontier(ep, sec, read, bookmark.getAutoSave(), story)) {
        recordHold.clearHeld();
        held = false;
    } else if (opts.mayStartHold && recordHold.startsHold(document.referrer, location.origin, _navigationType())) {
        recordHold.setHeld();
        held = true;
    }
    bookmark.setAutoRecordSuppressed({ reachedRead: held, autoSave: held || !canWriteAutoSave(ep, sec, read, story) });
    if (!held) bookmark.recordReached(ep, sec);
    holdBadge.setVisible(held);
}

/**
 * Scene[] から bg.ts が要るフィールドだけを取り出す（Scene 全体は渡さない＝content を bg へ漏らさない）。
 * BgLayerSpec は Pick なのでフィールドを落としても型エラーにならず、本文モード／あとがきモードの片方だけ
 * 取りこぼしても静かに機能が抜ける。それを防ぐため変換はこの1箇所に集約する（両モードから呼ぶ）。
 */
// stage を localStorage に控える。目次（index.html）と 3 シェルの早期 <script> が次回ロードのパース時点で読み、
// キーカラーと目次の巻の絵（core/theme の規約で stage から引く）を先付けする＝FOUC と表紙のちらつきを消す。
// DOM も fetch も触らない（localStorage の同期書き込みのみ）。
// _cacheStageForToc(stage: StoryStage): void
function _cacheStageForToc(stage: StoryStage): void {
    try { localStorage.setItem('lirmena.storyStage', String(stage)); } catch { /* noop */ }
}

function _toBgLayerSpecs(scenes: Scene[]): BgLayerSpec[] {
    return scenes.map(s => ({ bgFile: s.bgFile, bgPositionX: s.bgPositionX, bgPositionY: s.bgPositionY, bgDim: s.bgDim }));
}

/** #main-container を取得し、wheel/pan/immersive/keyscroll の共通結線を行う（両モード共通） */
function _initMainContainer(): HTMLElement {
    const mainContainer = required(document.querySelector<HTMLElement>('#main-container'), '#main-container');
    mainContainer.addEventListener('wheel', (e) => {
        if (axis.getMode() === 'horizontal') return;
        // Ctrl（Mac の Firefox は Cmd も）つきのホイールはブラウザの拡大縮小＝止めずに任せる。
        // タッチパッドのピンチも ctrlKey つきの wheel で届く
        if (e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        const forward = axis.getProgressFromEvent(e) * WHEEL_SCROLL_MULTIPLIER;
        // 動きを減らす設定のときは滑らかにしない（その場で移る。着く位置は同じ）
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        mainContainer.scrollBy({ left: -forward, behavior: reduce ? 'auto' : 'smooth' });
    }, { passive: false });
    pan.init();
    immersive.init();
    keyscroll.init();
    return mainContainer;
}

// スクロールが止まったことを reader.handleScrollEnd へ伝える（止まった位置を 1 回書く。reader.ts 冒頭の ⑤）。
// scrollend 未対応のブラウザ（Safari 26.2 より前）では scroll ごとに伝え、reader 側の静かな時間の待ちが
// 「scroll が来なくなった」の判定を兼ねる（characters.ts の _wireWheel と同じ流儀）。bg.subscribe の後に呼ぶ（両モード共通）。
// _wireScrollEnd(container: HTMLElement): void
function _wireScrollEnd(container: HTMLElement): void {
    const type = 'onscrollend' in window ? 'scrollend' : 'scroll';
    container.addEventListener(type, () => { reader.handleScrollEnd(); }, { passive: true });
}

/**
 * 起動時の初期スクロール位置を優先度順で決定し #main-container に適用する（本文モード用）。
 * 1. pendingJump / 2. pendingScrollEnd（読破済みなら末尾、未読なら先頭）/ 3. history.state ratio → autosave / 4. sec 先頭
 */
function _restoreInitialScroll(container: HTMLElement, address: SecAddress): void {
    const { ep, sec } = address;

    const jump = bookmark.readPendingJump();
    if (jump?.ep === ep && jump.sec === sec) {
        bookmark.clearPendingJump();
        if (jump.ratio) _scrollToRatio(container, jump.ratio);
        else if (jump.scene > 0) _scrollToScene(jump.scene);
        else _scrollToHead(container);
        return;
    }

    // 「もどる」系の着地（要件 06-6）。読破済みなら末尾、未読なら先頭。末尾の着地は読了ラインより先なので、
    // 未読の節へ運ぶと読まずに読破が付く（巻末なら stage まで上がる）。
    const end = bookmark.readPendingScrollEnd();
    if (end?.ep === ep && end.sec === sec) {
        bookmark.clearPendingScrollEnd();
        if (bookmark.hasRead(ep, sec)) _scrollToEnd(container);
        else _scrollToHead(container);
        return;
    }

    if (!_isInAppNavigation()) {
        const histRatio = bookmark.readScrollFromHistory();
        if (histRatio !== null) {
            _scrollToRatio(container, histRatio);
            return;
        }
        const auto = bookmark.getAutoSave();
        if (auto?.ep === ep && auto.sec === sec) {
            _scrollToRatio(container, auto.ratio);
            return;
        }
    }

    _scrollToHead(container);
}

/**
 * あとがきモード用の初期スクロール位置決定（要件 06-6）。あとがきは位置を保存しないので、
 * history.state ratio（リロード・戻る/進む・外部から）→ 先頭 の 2 段だけ。
 */
function _restoreInitialScrollAfterword(container: HTMLElement): void {
    if (!_isInAppNavigation()) {
        const histRatio = bookmark.readScrollFromHistory();
        if (histRatio !== null) {
            _scrollToRatio(container, histRatio);
            return;
        }
    }

    _scrollToHead(container);
}

function _scrollToHead(container: HTMLElement): void {
    axis.setProgress(container, 0);
}

function _scrollToRatio(container: HTMLElement, ratio: number): void {
    const range = axis.getProgressRange(container);
    axis.setProgress(container, Math.min(1, Math.max(0, ratio)) * range);
}

function _onWritingModeChange(container: HTMLElement): void {
    _scrollToRatio(container, reader.getLastRatio());
    tutorial.reposition();
    container.dispatchEvent(new Event('scroll'));
}

function _onDeviceChange(container: HTMLElement): void {
    _scrollToRatio(container, reader.getLastRatio());
    tutorial.reposition();
    container.dispatchEvent(new Event('scroll'));
}

function _scrollToEnd(container: HTMLElement): void {
    const range = axis.getProgressRange(container);
    if (range <= 0) return;
    const ratio = settings.getReadingAnchor() / 100;
    const target = range - axis.getClientSize(container) * (1 - ratio);
    axis.setProgress(container, Math.max(0, target));
}

function _scrollToScene(scene: number): void {
    const scenes = document.querySelectorAll<HTMLElement>('#scene-content .scene');
    const el = scenes[scene - 1];
    if (!el) return;
    el.scrollIntoView(axis.isReverse() ? { inline: 'start', block: 'nearest' } : { block: 'start', inline: 'nearest' });
}

function _isExternalEntry(): boolean {
    return recordHold.isExternalReferrer(document.referrer, location.origin);
}

function _navigationType(): string {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return nav?.type ?? 'navigate';
}

function _isInAppNavigation(): boolean {
    return _navigationType() === 'navigate' && !_isExternalEntry();
}

/**
 * <body> の data-* を読み、本文モード ({ kind:'sec', ep, sec }) または
 * あとがきモード ({ kind:'afterword', vol }) を返す。どちらとも解釈できなければ null。
 * あとがきモードは data-kind="afterword" と数値の data-vol の両方が要る。
 */
function _readAddress(): PageAddressLocal | null {
    const ds = document.body.dataset;
    if (ds.kind === 'afterword') {
        const volNum = Number(ds.vol);
        if (!Number.isInteger(volNum) || volNum < 1) return null;
        return { kind: 'afterword', vol: volNum };
    }
    const epNum = Number(ds.ep);
    const secNum = Number(ds.sec);
    if (!Number.isInteger(epNum) || !Number.isInteger(secNum) || epNum < 1 || secNum < 1) {
        return null;
    }
    return { kind: 'sec', ep: epNum, sec: secNum };
}

function _showError(message: string): void {
    const loadingEl = document.querySelector<HTMLElement>('#loading');
    const errorEl = document.querySelector<HTMLElement>('#error-message');
    const containerEl = document.querySelector<HTMLElement>('#main-container');
    if (loadingEl) loadingEl.hidden = true;
    if (errorEl) {
        errorEl.textContent = message;
        errorEl.hidden = false;
    }
    if (containerEl) {
        containerEl.hidden = true;
    }
    document.documentElement.classList.remove('at-opening');
}
