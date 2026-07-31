#!/usr/bin/env bash
set -euo pipefail

APP_NAME="zhongjing-quote"
INSTALL_ROOT="/opt/zhongjing"
RELEASES_DIR="${INSTALL_ROOT}/releases"
CURRENT_LINK="${INSTALL_ROOT}/current"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "缺少命令：$1"
}

(( EUID == 0 )) || fail "请使用 sudo 运行回滚脚本"
[[ $# -eq 1 ]] || fail "用法：sudo bash deploy/tencent/rollback.sh <release-id>"

release_id="$1"
[[ "${release_id}" =~ ^[A-Za-z0-9._-]+$ ]] \
  || fail "release-id 只能包含字母、数字、点、下划线和短横线"

for command_name in readlink systemctl ln mv rm bash; do
  require_command "${command_name}"
done
[[ -d "${RELEASES_DIR}" ]] || fail "发布目录不存在：${RELEASES_DIR}"
[[ -L "${CURRENT_LINK}" ]] || fail "当前版本不是受管符号链接：${CURRENT_LINK}"

releases_real="$(readlink -f -- "${RELEASES_DIR}")"
target_candidate="${RELEASES_DIR}/${release_id}"
[[ -d "${target_candidate}" ]] || fail "指定 release 不存在：${release_id}"
target_real="$(readlink -f -- "${target_candidate}")"
current_real="$(readlink -f -- "${CURRENT_LINK}")"

[[ -n "${releases_real}" && "${releases_real}" != "/" ]] \
  || fail "无法确认 releases 安全路径"
[[ "${target_real}" == "${releases_real}/"* ]] \
  || fail "指定 release 解析后超出发布目录"
[[ "${current_real}" == "${releases_real}/"* ]] \
  || fail "当前版本解析后超出发布目录"
[[ -f "${target_real}/server.js" ]] \
  || fail "指定 release 缺少 server.js：${release_id}"
[[ "${target_real}" != "${current_real}" ]] \
  || fail "指定 release 已经是当前版本"

service_was_active=0
if systemctl is-active --quiet "${APP_NAME}.service"; then
  service_was_active=1
  systemctl stop "${APP_NAME}.service"
fi

printf '==> 回滚前备份数据库、上传文件和正式出具文件\n'
if ! QUIESCE_SERVICE=0 bash "${SCRIPT_DIR}/backup.sh"; then
  if (( service_was_active == 1 )); then
    systemctl start "${APP_NAME}.service" || true
  fi
  fail "备份失败，未切换 release"
fi

rollback_link="${INSTALL_ROOT}/.rollback-${release_id}-$$"
if ! ln -s "${target_real}" "${rollback_link}" \
  || ! mv -Tf "${rollback_link}" "${CURRENT_LINK}"; then
  rm -f -- "${rollback_link}"
  if (( service_was_active == 1 )); then
    systemctl start "${APP_NAME}.service" || true
  fi
  fail "无法原子切换到指定 release；当前版本未改变"
fi

printf '==> 已切换到 %s，启动并检查\n' "${target_real}"
if systemctl restart "${APP_NAME}.service" \
  && bash "${SCRIPT_DIR}/health-check.sh" "http://127.0.0.1:3001"; then
  printf '回滚成功：%s\n' "${target_real}"
  exit 0
fi

printf 'ERROR: 指定 release 健康检查失败，恢复原版本 %s\n' "${current_real}" >&2
restore_link="${INSTALL_ROOT}/.restore-previous-$$"
if ! ln -s "${current_real}" "${restore_link}" \
  || ! mv -Tf "${restore_link}" "${CURRENT_LINK}"; then
  rm -f -- "${restore_link}"
  systemctl stop "${APP_NAME}.service" || true
  fail "无法恢复原版本符号链接；服务已停止，请立即人工处理"
fi
systemctl restart "${APP_NAME}.service" || true
bash "${SCRIPT_DIR}/health-check.sh" "http://127.0.0.1:3001" || true
exit 1
