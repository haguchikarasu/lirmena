#!/usr/bin/env bash
# site-changed.sh — deploy.yml の判定ジョブの本体（plans/2026-12-02-check-gates-hardening.md の段階 4）。
# 「最後に deploy が成功した run のコミット」から、いまのコミットまでに public/ の外が変わったかを見て、
# GITHUB_OUTPUT に site=true / site=false を書く。site=false なら e2e を飛ばす（コンテンツだけの公開では e2e を回さない＝作者の決定 1）。
#
# 起点を push の before にしない理由：concurrency（cancel-in-progress）で取り消された run のサイトの変更を、
# 後から来た本文だけの push が e2e なしで公開してしまうため（計画の F4）。起点を「公開に成功した最後の状態」にすれば、
# まだ公開されていないサイトの変更は必ず差分に入る。
#
# 迷ったら回す：起点が取れない・手元に無い・diff が失敗した、のどれでも site=true にする。
#
# 環境変数：
#   GITHUB_OUTPUT・GITHUB_REPOSITORY・GITHUB_SHA … Actions が渡す
#   GH_TOKEN … gh run list 用（判定ジョブに actions: read を持たせる）
#   SITE_CHANGED_BASE … 試験用。指定すると gh を呼ばずにこれを起点にする（空文字なら「起点が取れない」）
set -u

out() {
    echo "site=$1" >> "$GITHUB_OUTPUT"
    echo "判定: site=$1（$2）"
}

if [ "${SITE_CHANGED_BASE+set}" = set ]; then
    base="$SITE_CHANGED_BASE"
else
    if ! base=$(gh run list --repo "$GITHUB_REPOSITORY" --workflow deploy.yml --branch main --status success \
            --limit 1 --json headSha --jq '.[0].headSha // empty' 2>&1); then
        out true "起点を取れない: $base"
        exit 0
    fi
fi

if [ -z "$base" ]; then
    out true "成功した deploy の run が無い"
    exit 0
fi
if ! git cat-file -e "${base}^{commit}" 2>/dev/null; then
    out true "起点 $base が手元に無い"
    exit 0
fi
if ! files=$(git -c core.quotepath=false diff --no-renames --name-only "$base" "$GITHUB_SHA" -- . ':!public'); then
    out true "diff に失敗した（起点 $base）"
    exit 0
fi

if [ -n "$files" ]; then
    echo "public/ の外で変わったファイル："
    echo "$files"
    out true "public/ の外が変わった（起点 $base）"
else
    out false "public/ の下だけ（起点 $base）"
fi
