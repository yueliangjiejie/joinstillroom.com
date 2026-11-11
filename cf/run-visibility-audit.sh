#!/usr/bin/env bash
# 搜索可见性七层审计（上线后跑）
# 用法：bash "/Users/yguyg/ObsidianVaults/小红书知识库/08.项目/23.线上寺庙/temple/cf/run-visibility-audit.sh"
# 说明：脚本用绝对路径调用，与当前所在目录无关；Python 脚本只依赖标准库，无需 pip install。
set -u

SKILL="$HOME/.workbuddy/skills/search-visibility-launch-audit"
PUBLIC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../public" && pwd)"
SITE="https://joinstillroom.com"

if [ ! -f "$SKILL/SKILL.md" ]; then
  echo "找不到 skill 目录：$SKILL" >&2
  exit 1
fi

echo "目标站点 : $SITE"
echo "脚本目录 : $SKILL/scripts"
echo "本地部署目录 : $PUBLIC_DIR"
echo "提示：脚本默认忽略环境代理，直连测试；全站报不可达时再考虑加 --proxy。"

fails=0
run() {
  local name="$1"; shift
  printf '\n===== %s =====\n' "$name"
  python3 "$SKILL/scripts/$name" "$@"
  local rc=$?
  printf '----- %s 退出码: %s -----\n' "$name" "$rc"
  if [ "$rc" -ne 0 ]; then fails=$((fails + 1)); fi
  return 0
}

run robots_audit.py          "$SITE"
run crawler_reachability.py  "$SITE"
run supplement_check.py      "$SITE"
run sitemap_url_sweep.py     "$SITE"
run internal_link_audit.py   "$SITE"
# Google 走 DNS TXT 网域属性，线上没有 google-site-verification meta 属正常；
# 此项主要看验证物有没有被 .html 307 规范化，报「无 meta」不是故障。
run verification_check.py    "$SITE" --repo-dir "$PUBLIC_DIR"
run deploy_drift.py          "$SITE" "$PUBLIC_DIR"

printf '\n===== 汇总：%s 个脚本返回非 0 =====\n' "$fails"
echo "注意：退出码非 0 也可能是「尚未开通该验证物」，请逐条看上面的输出，别直接当成站点故障。"
echo "验收闸门：robots 托管注入块 0 行 + 各 UA 200 且正文 >100 字节 + sitemap 两条 200 + drift=no。"
