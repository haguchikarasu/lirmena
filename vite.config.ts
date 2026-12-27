import { defineConfig, type Plugin } from 'vite'
import { resolve } from 'path'
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, existsSync } from 'fs'
import { validateStoryFiles, isStoryData } from './src/story-integrity'
import { embedStageTable } from './src/volumes'
import { bgStub } from './src/bg-stub'
import { afterwordPageTitle, episodePageTitle, fillPageMeta, sectionPageTitle } from './src/page-meta'

// マルチページ構成（1ページ＝1sec）のビルド設定。
// - 本文/タイトルページ／巻末あとがきは templates/{reader,title}.html を雛形に、pages() プラグインが
//   public/story.json から contents/[ep]-[sec].html / contents/[ep]-00.html / contents/vol[XX]-afterword.html を
//   build/serve 両方で自動生成する（手書きシェルは廃止）。生成物 contents/ は .gitignore（触らない＝雛形と
//   プラグインだけを追跡する）。
// - 生成前に story.json の整合（と characters.json との整合＝(o)）を story-integrity.ts の純関数で検査し、違反があれば throw して build を止める。
//   build と preview では本文の検査（(r)〜(u)：公開済みの本文と画像の実在・記法・スタブタグ）も足す。dev では走らせない。
//   dev サーバだけは止めずに警告を出し、直して保存したら復帰する（pages() のコメント）。
// - 生成 HTML は Vite の MPA 入力として登録され、各ページの <script src="/src/{main,title}.ts"> を
//   解決し、そこが import する CSS 込みでバンドルする。<script>/<link> は Vite が base 付き・ハッシュ名へ自動書換。
// - 目次ページ index.html も MPA 入力（src/index.ts と目次 CSS を import）。
// - ページをまたいで共通の静的な HTML（設定・共有のポップアップ）は templates/parts/*.html に 1 つずつ置き、
//   各ページの `<!-- include: parts/xxx.html -->` の 1 行を expandIncludes が中身に置き換える。
//   本文/タイトル/あとがきページは generatePages が**書き出す時点で**展開する（contents/*.html の実ファイルに
//   中身が入る＝lirmena の plugins を通さないエディタのプレビューでもそのまま効く）。
// - 生成ページの題（<title>・og:title）と正規 URL（og:url）はページごとに埋める。文言は src/page-meta.ts が
//   story.json の値から組み立て、雛形の {{pageTitle}} / {{pageFile}} へ HTML エスケープして入れる（要件 07）。目次・用語集は
//   transformIndexHtml（order: 'pre'）が dev・build の両方で展開する。
// - 出力はハッシュ名（Vite 既定＝固定名指定を置かない）。固定名参照をやめたのでデプロイ直後のキャッシュ
//   新旧不整合（HTML は新・JS は旧）が構造的に起きない。

const pad = (n: number): string => String(n).padStart(2, '0')

// 本文ページ用の body 属性文字列
function bodyAttrsSec(ep: number, sec: number): string {
  return `data-ep="${ep}" data-sec="${sec}"`
}

// あとがきページ用の body 属性文字列
function bodyAttrsAfterword(vol: number): string {
  return `data-vol="${vol}" data-kind="afterword"`
}

// contents/*.html から見た vol の favicon 相対パス。stage に応じた動的差し替えは目次のみ（本文/タイトル/
// あとがきページは自分の属する vol の favicon で静的に埋める。stage 5 の完結相当は本編読了後の目次到達で
// 初めて発火するので、本文ページ側で favicon を差し替える必要はない）。
// 命名規則：vol[XX]/favicon[N].png（N は vol.volume と一致。最終 vol のみ stage 5＝完結用 favicon5.png も
// 併置し、それは index.ts の動的差し替えでのみ参照される＝本文/タイトル/あとがき静的埋め込みは vol.volume 番のみ）。
function faviconHrefFor(vol: number): string {
  return `../vol${pad(vol)}/favicon${vol}.png`
}

// `<!-- include: parts/xxx.html -->` を templates/ からの相対パスのファイルの中身に置き換える（1 段だけ・入れ子なし）。
// 名前は parts/ 直下の英小文字・数字・ハイフンだけ（templates の外を読ませない）。見つからなければ throw して
// build を止める（差し込み漏れのまま設定ポップアップが空のページを出さない）。
// expandIncludes(html: string, root: string): string
export function expandIncludes(html: string, root: string): string {
  return html.replace(/<!--\s*include:\s*(\S+?)\s*-->/g, (_m, rel: string) => {
    if (!/^parts\/[a-z0-9-]+\.html$/.test(rel)) {
      throw new Error(`include の指定が不正: ${rel}（parts/<名前>.html だけを受け付ける）`)
    }
    const file = resolve(root, 'templates', rel)
    if (!existsSync(file)) throw new Error(`include の断片が無い: templates/${rel}`)
    return readFileSync(file, 'utf-8').trim()
  })
}

// reader.html の {{bodyAttrs}} / {{faviconHref}} プレースホルダを埋める
function renderReaderTpl(tpl: string, attrs: string, faviconHref: string): string {
  return tpl
    .replace(/\{\{bodyAttrs\}\}/g, attrs)
    .replace(/\{\{faviconHref\}\}/g, faviconHref)
}

// title.html の {{ep}} / {{sec}} / {{faviconHref}} プレースホルダを埋める（既存互換）
function renderTitleTpl(tpl: string, ep: number, sec: number, faviconHref: string): string {
  return tpl
    .replace(/\{\{ep\}\}/g, String(ep))
    .replace(/\{\{sec\}\}/g, String(sec))
    .replace(/\{\{faviconHref\}\}/g, faviconHref)
}

// public/characters.json を読んで JSON のまま返す。無い・壊れているときは undefined
// （形の検査は story-integrity の (o) に任せる＝「配列でない」として build を止める）。
function readCharacters(root: string): unknown {
  try {
    return JSON.parse(readFileSync(resolve(root, 'public/characters.json'), 'utf-8'))
  } catch {
    return undefined
  }
}

// story.json ＋ テンプレ2種から contents/[ep]-[sec].html / [ep]-00.html / vol[XX]-afterword.html を全生成し、
// 生成パス配列を返す。生成範囲：各 vol 各 ep について title(sec=0) 1本 ＋ sections 配列分の reader、
// vol.afterword.published=true のときはさらに vol[XX]-afterword.html。published 無関係で HTML は全生成
// （旧手書きシェルと一致）。
// checkBodies：本文の検査（story-integrity の (r)〜(u)＝本文・画像の実在・記法・スタブ）も走らせるか。
// build と preview だけ true にする（dev では下書きの途中のスタブや書きかけの記法で止めない。作者の決定 2026-12-02）。
function generatePages(root: string, checkBodies = false): string[] {
  // JSON の中身は検査するまで分からない＝unknown で受け、形を確かめてから StoryData として使う
  const raw: unknown = JSON.parse(
    readFileSync(resolve(root, 'public/story.json'), 'utf-8'),
  )

  // ── 整合チェック（違反時は build fail）─────────────────────────
  const errors = validateStoryFiles(raw, {
    afterwordTxtExists: (vol) =>
      existsSync(resolve(root, `public/vol${pad(vol)}/vol${pad(vol)}-afterword.txt`)),
    // 巻の素材（(q)）。path は public からの相対（規約は src/core/theme.ts が持つ）
    themeFileExists: (path) => existsSync(resolve(root, 'public', path)),
    // 人物の画像（(o)）。path は public からの相対（規約は src/core/chara.ts が持つ）
    charaFileExists: (path) => existsSync(resolve(root, 'public', path)),
    characters: readCharacters(root),
    // 本文（(r)〜(u)）。path は public からの相対。読めなければ null（無い扱い）
    bodies: checkBodies
      ? {
          readText: (path) => {
            const f = resolve(root, 'public', path)
            return existsSync(f) ? readFileSync(f, 'utf-8') : null
          },
          fileExists: (path) => existsSync(resolve(root, 'public', path)),
        }
      : undefined,
  })
  if (errors.length > 0) {
    throw new Error(`story.json / characters.json 整合違反:\n  - ${errors.join('\n  - ')}`)
  }
  // 上の検査に形の検査 (v) が入っているので、ここで落ちることは無い（型を付けるための確認）
  if (!isStoryData(raw)) throw new Error('story.json の形が崩れている')
  const story = raw

  const readerTpl = expandIncludes(readFileSync(resolve(root, 'templates/reader.html'), 'utf-8'), root)
  const titleTpl = expandIncludes(readFileSync(resolve(root, 'templates/title.html'), 'utf-8'), root)

  const outDir = resolve(root, 'contents')
  mkdirSync(outDir, { recursive: true })
  // 既存の生成 html を掃除（削除 sec の残留防止）。生成専用 dir なので html のみ対象。
  for (const f of readdirSync(outDir)) {
    if (f.endsWith('.html')) rmSync(resolve(outDir, f))
  }

  const paths: string[] = []
  for (const vol of story) {
    const favicon = faviconHrefFor(vol.volume)
    for (const ep of vol.episodes) {
      // タイトルページ (sec=0)
      const titlePath = resolve(outDir, `${pad(ep.id)}-00.html`)
      const titleFile = `${pad(ep.id)}-00.html`
      writeFileSync(titlePath, fillPageMeta(renderTitleTpl(titleTpl, ep.id, 0, favicon), episodePageTitle(ep), titleFile))
      paths.push(titlePath)
      // 本文ページ
      for (const sec of ep.sections) {
        const file = `${pad(ep.id)}-${pad(sec.id)}.html`
        const p = resolve(outDir, file)
        writeFileSync(p, fillPageMeta(renderReaderTpl(readerTpl, bodyAttrsSec(ep.id, sec.id), favicon), sectionPageTitle(ep, sec.id), file))
        paths.push(p)
      }
    }
    // あとがきページ（published=true のときだけ生成）
    if (vol.afterword.published) {
      const file = `vol${pad(vol.volume)}-afterword.html`
      const afterwordPath = resolve(outDir, file)
      writeFileSync(afterwordPath, fillPageMeta(renderReaderTpl(readerTpl, bodyAttrsAfterword(vol.volume), favicon), afterwordPageTitle(vol.volume), file))
      paths.push(afterwordPath)
    }
  }
  return paths
}

// 本文/タイトル/あとがきページを story.json から自動生成し、MPA 入力に登録するプラグイン。
function pages(root: string): Plugin {
  // dev の起動時に検査・生成が落ちたときの例外。configureServer が受け取ってログとブラウザのエラー表示に出し、
  // 直して保存されるまで持ち続ける（undefined＝落ちていない）。
  let startupError: Error | undefined
  return {
    name: 'lirmena-pages',
    // build/serve 両方で最初に走る。ページを実ファイル生成し MPA 入力として登録する
    // （serve では生成した実ファイルを dev サーバがそのまま配信＝middleware 不要）。
    // dev（serve で preview でない）だけは、検査が落ちても起動を止めない：例外を startupError に預けて
    // 前回の生成物のまま立ち上げ、直して保存したら configureServer の監視が再生成して復帰する
    // （以前は起動時だけ throw して dev が立ち上がらず、直すたびに立て直す必要があった）。
    // build と preview は従来どおり throw して止める＝公開の出口の検査は弱めない。
    config(_config, env) {
      let pagePaths: string[] = []
      if (env.command === 'serve' && !env.isPreview) {
        try {
          pagePaths = generatePages(root)
        } catch (e) {
          startupError = e instanceof Error ? e : new Error(String(e))
        }
      } else {
        pagePaths = generatePages(root, true)
      }
      // 静的なページ（目次・資料ページ 3 枚）はここに直書きする。この input は丸ごと上書きなので、足し忘れたページはビルドされない
      // （dev は root の HTML をそのまま配信するので気づけない＝preview / 本番だけ 404 になる）
      const staticPages = ['index.html', 'characters.html', 'map.html', 'glossary.html'].map(p => resolve(root, p))
      return { build: { rolldownOptions: { input: [...staticPages, ...pagePaths] } } }
    },
    // dev：story.json / characters.json / テンプレ・差し込みの断片の変更を監視し、再生成して full-reload する（検査が落ちてもサーバは落とさない）。
    // characters.json は生成には使わないが、story-integrity (o) の入力なので直したら検査を走らせ直す。
    // 検査が落ちているあいだは public/ の下の追加・削除・変更でも走らせ直す（足りない画像・あとがきの txt を置いたら、
    // それで復帰する。通っているときは見ない＝本文の保存のたびに全ページを作り直さない）。
    // 断片（templates/parts/*.html）は起動時にあるものだけを見る（足したら dev を立て直す）。
    configureServer(server) {
      const partsDir = resolve(root, 'templates/parts')
      const parts = existsSync(partsDir)
        ? readdirSync(partsDir).filter((f) => f.endsWith('.html')).map((f) => resolve(partsDir, f))
        : []
      const watched = [
        resolve(root, 'public/story.json'),
        resolve(root, 'public/characters.json'),
        resolve(root, 'templates/reader.html'),
        resolve(root, 'templates/title.html'),
        ...parts,
      ].map((p) => p.replace(/\\/g, '/'))
      for (const f of watched) server.watcher.add(f)
      // 再生成は変更が落ち着いてから 1 回だけ行い（sync-draft のように複数のファイルが続けて書き換わると、途中の
      // 食い違った状態で検査が落ちる）、検査・JSON の失敗はログとブラウザのエラー表示に出すだけでサーバは落とさない
      // （以前は例外が監視のコールバックから漏れて dev サーバのプロセスごと落ちた。2026-11-03 に sync-draft で実際に起きた）。
      // 失敗したときは前回の生成物が残る＝直して保存すれば再生成される。
      // lastError は「いま落ちている」ことを持つ。後から開いたタブにもエラー表示を出すため、つながったタブにだけ送り直す
      // （全員宛てにすると、閉じて前回の生成物を見ていたタブにまで出直す）。
      // つながっているタブが無いときは送らない：Vite は相手のいない error を預かって次につながったタブに渡すので、
      // ブラウザを開く前に直すと、預かった古いエラーが最初のタブに出てしまう（Codex のレビューで判明）。
      let lastError: Error | undefined
      const errorPayload = (err: Error) => ({ type: 'error' as const, err: { message: err.message, stack: err.stack ?? '' } })
      const report = (err: Error): void => {
        lastError = err
        server.config.logger.error(`[lirmena-pages] ページを再生成できない（前回の生成物のまま。直して保存すれば復帰する）：\n${err.message}`, { timestamp: true })
        if (server.ws.clients.size > 0) server.ws.send(errorPayload(err))
      }
      if (startupError) report(startupError)
      server.ws.on('connection', (socket: { send: (data: string) => void }) => {
        if (lastError) socket.send(JSON.stringify(errorPayload(lastError)))
      })
      const publicDir = resolve(root, 'public').replace(/\\/g, '/') + '/'
      let timer: ReturnType<typeof setTimeout> | undefined
      const onFsEvent = (file: string): void => {
        const f = file.replace(/\\/g, '/')
        if (!watched.includes(f) && !(lastError && f.startsWith(publicDir))) return
        clearTimeout(timer)
        timer = setTimeout(() => {
          try {
            generatePages(root)
            if (lastError) server.config.logger.info('[lirmena-pages] 検査が通った。ページを再生成した', { timestamp: true })
            lastError = undefined
            server.ws.send({ type: 'full-reload' })
          } catch (e) {
            report(e instanceof Error ? e : new Error(String(e)))
          }
        }, 200)
      }
      server.watcher.on('change', onFsEvent)
      server.watcher.on('add', onFsEvent)
      server.watcher.on('unlink', onFsEvent)
    },
    // 目次・資料ページ（root 直下の静的ページ）の差し込みを展開する。'pre' で Vite が HTML を解析する前に行う
    // （断片の中の要素も通常の HTML として扱わせる）。生成ページは generatePages で展開済みなので素通りする。
    // 目次の「読破キー → stage」の表もここで埋める（印を持つのは index.html だけ。要件 06-7「次巻の公開直後」）。
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const expanded = expandIncludes(html, root)
        let story: unknown
        try {
          story = JSON.parse(readFileSync(resolve(root, 'public/story.json'), 'utf-8'))
        } catch (e) {
          if (ctx.server) return expanded // dev：下の「dev は止めない」と同じ
          throw e
        }
        if (!isStoryData(story)) {
          // dev は story.json の違反でページを止めない（作者の要望。違反は pages() がターミナルとブラウザのエラー表示に出している）。
          // 表を埋めずに返す＝印 {/*stage-table*/} は空の表として読まれ、目次の Stage は story.json の計算だけで決まる。
          // build はここに来る前に pages() の config が整合違反で止めるが、念のため止める（preview は build の生成物を配るだけ）
          if (ctx.server) return expanded
          throw new Error('story.json の形が崩れている')
        }
        return embedStageTable(expanded, story)
      },
    },
  }
}

// 本体 CSS の <link> を前へ寄せるプラグイン（pages() と分けたのは transformIndexHtml を順序違いで 2 つ持つため）。
function cssFirst(): Plugin {
  return {
    name: 'lirmena-css-first',
    // 本体 CSS の <link rel="stylesheet"> を <script type="module"> より前に移動する（FOUC 回避）。
    // Vite 既定では script の後ろに link が置かれ、CSS の render blocking が効くまでの一瞬に body の
    // 生 DOM（配置未指定のボタン等）が見えることがある。link を先頭側へ寄せて旧シェル構成と同じ順序に戻す。
    // 'post' で Vite が bundled tags を挿入した後に走らせる（build/serve 両方に効く）。
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const links: string[] = []
        // <link ...> を1つずつ見て、rel="stylesheet" かつ href を持つものだけ移動する。
        // href を持たない空の <link rel="stylesheet"> や rel="icon"/"modulepreload" は対象外。
        const stripped = html.replace(/[ \t]*<link\b[^>]*>\s*/g, (m) => {
          if (/\brel="stylesheet"/.test(m) && /\bhref="[^"]+"/.test(m)) {
            links.push(m.trim())
            return ''
          }
          return m
        })
        if (links.length === 0) return html
        // 最初の <script type="module"> の前に挿入（見つからない場合は </head> 直前）。
        const injectBefore = /<script\s+type="module"/
        if (injectBefore.test(stripped)) {
          return stripped.replace(injectBefore, `${links.join('\n  ')}\n  <script type="module"`)
        }
        return stripped.replace(/<\/head>/, `${links.join('\n  ')}\n</head>`)
      },
    },
  }
}

// dev サーバでだけ、CSS が入るまで body を隠すプラグイン（FOUC 回避・dev 専用）。
// build の HTML は cssFirst() が CSS の <link> を script より前に置く＝render blocking で FOUC は起きない。
// dev の Vite は CSS を JS（モジュール）から <style> で差し込むので、HTML に <link> が無く、モジュールが動くまでの
// 一瞬に素の DOM が見える（スマホで devtunnel 越しに見ると特に長い）。そこで dev だけ head に「body を透明にする」
// <style> を足し、エントリのモジュールの後ろに置いた小さなモジュールで外す（モジュールは書いた順に動き、エントリが
// import した CSS はその本体より前に差し込まれる＝外すときには CSS が入っている）。スクリプトが落ちたときに
// 画面が真っ白のままにならないよう、CSS のアニメーションで 2.5 秒後には必ず見せる。本番の HTML には何も足さない。
function devFoucGuard(): Plugin {
  return {
    name: 'lirmena-dev-fouc-guard',
    apply: 'serve',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const style = '<style id="dev-fouc-guard">body{opacity:0;animation:dev-fouc-show 0s 2.5s forwards}@keyframes dev-fouc-show{to{opacity:1}}</style>'
        const release = '<script type="module">document.getElementById("dev-fouc-guard")?.remove()</script>'
        return html.replace('</head>', `${style}\n</head>`).replace('</body>', `${release}\n</body>`)
      },
    },
  }
}

export default defineConfig({
  base: '/lirmena/',
  // Vite の htmlInlineProxyPlugin は id と config.root を case-sensitive な String.replace で
  // 突き合わせてキャッシュキーを組む（vitejs/vite#16324）。Windows で cwd と __dirname のドライブ文字
  // casing が食い違う（`c:` vs `C:`）と templates の <style> ブロックの proxy キーがミスマッチし、
  // build が「No matching HTML proxy module found」で落ちる。root を __dirname に明示して、
  // pages() が rolldownOptions.input に流し込むパスと config.root の casing を構造的に一致させる。
  root: __dirname,
  // bgStub は制作用のスタブ背景（@@BG:stub=ラベル@@）を dev サーバでだけ返す。本体（src/）はこれを知らない
  // ＝結線はここだけ。仕様は src/bg-stub.ts 冒頭。
  plugins: [pages(__dirname), cssFirst(), bgStub(), devFoucGuard()],
  // dev サーバを LAN 公開する（スマホ等の実機確認用）。
  // host: true で全インターフェースにバインドし、起動時に Network URL を表示する。
  // port を固定し strictPort で空きポートへの自動ずらしを禁止する。
  // lirmena/ は 5174、lirmena-draft/ は 5173 と分けてあり、両者を同時に立ち上げても競合しない。
  // allowedHosts: '.local' は mDNS 経由（`http://<PC名>.local:5174/`）、
  // '.devtunnels.ms' は VS Code のポート転送（Dev Tunnels）経由のアクセスを許可する。
  server: { host: true, port: 5174, strictPort: true, allowedHosts: ['.local', '.devtunnels.ms'] },
  // preview サーバ（`vite preview`）も dev と同様に LAN 公開する。
  // preview の既定ポートは 4173。lirmena/ は 4174、lirmena-draft/ は 4173 と分けて併走可能にする。
  preview: { host: true, port: 4174, strictPort: true, allowedHosts: ['.local', '.devtunnels.ms'] },
  // build.rolldownOptions.input は pages() プラグインが config() で注入する（index.html ＋ 生成 contents/*.html）。
  // output はハッシュ名（Vite 既定）に戻すため固定名指定を置かない。
})
