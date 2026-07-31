#!/usr/bin/env bash
set -u

# 退出码：
#   0  检查通过
#   10 参数或本机依赖错误
#   20 /api/health 请求失败或返回非 2xx
#   21 /api/health 内容不是健康状态
#   30 登录页/首页入口请求失败或返回非 2xx
#   31 登录页/首页入口内容不正确

BASE_URL="${1:-${BASE_URL:-http://127.0.0.1:3001}}"
BASE_URL="${BASE_URL%/}"

if ! command -v curl >/dev/null 2>&1 || ! command -v node >/dev/null 2>&1; then
  printf 'ERROR: 健康检查需要 curl 和 node。\n' >&2
  exit 10
fi

if [[ ! "${BASE_URL}" =~ ^https?://[^/]+$ ]] || [[ "${BASE_URL}" =~ [[:space:]] ]]; then
  printf 'ERROR: BASE_URL 必须是 http(s)://主机[:端口]，不能包含路径：%s\n' "${BASE_URL}" >&2
  exit 10
fi

tmp_dir="$(mktemp -d 2>/dev/null)" || {
  printf 'ERROR: 无法创建临时目录。\n' >&2
  exit 10
}
trap 'rm -rf -- "${tmp_dir}"' EXIT

health_file="${tmp_dir}/health.json"
if ! health_status="$(curl --noproxy '*' -sS --max-time 8 -o "${health_file}" -w '%{http_code}' \
  "${BASE_URL}/api/health")"; then
  printf 'ERROR: 无法请求 %s/api/health。\n' "${BASE_URL}" >&2
  exit 20
fi
if [[ ! "${health_status}" =~ ^2[0-9][0-9]$ ]]; then
  printf 'ERROR: /api/health 返回 HTTP %s。\n' "${health_status}" >&2
  exit 20
fi
if ! node -e '
  const fs = require("node:fs");
  const value = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  if (value?.ok !== true || value?.data?.status !== "healthy" || value?.data?.database !== "sqlite") {
    process.exit(1);
  }
' "${health_file}" >/dev/null 2>&1; then
  printf 'ERROR: /api/health 未返回 healthy/sqlite 状态。\n' >&2
  exit 21
fi

home_file="${tmp_dir}/home.html"
if ! home_status="$(curl --noproxy '*' -sS --max-time 8 -o "${home_file}" -w '%{http_code}' \
  "${BASE_URL}/")"; then
  printf 'ERROR: 无法请求登录页/首页入口 %s/。\n' "${BASE_URL}" >&2
  exit 30
fi
if [[ ! "${home_status}" =~ ^2[0-9][0-9]$ ]]; then
  printf 'ERROR: 登录页/首页入口返回 HTTP %s。\n' "${home_status}" >&2
  exit 30
fi
if ! grep -Fq '中京智价' "${home_file}"; then
  printf 'ERROR: 登录页/首页入口缺少“中京智价”标识。\n' >&2
  exit 31
fi

printf 'PASS: %s 的接口健康，登录页/首页入口可访问。\n' "${BASE_URL}"
