#!/usr/bin/env bash
set -euo pipefail

APP_NAME="zhongjing-quote"
SERVICE_USER="zhongjing"
SERVICE_GROUP="zhongjing"
INSTALL_ROOT="/opt/zhongjing"
RELEASES_DIR="${INSTALL_ROOT}/releases"
CURRENT_LINK="${INSTALL_ROOT}/current"
STATE_ROOT="/var/lib/zhongjing"
ENV_DIR="/etc/zhongjing"
ENV_FILE="${ENV_DIR}/quote-agent.env"
SYSTEMD_UNIT="/etc/systemd/system/${APP_NAME}.service"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd)"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "缺少命令：$1"
}

if (( EUID == 0 )); then
  SUDO=()
else
  require_command sudo
  SUDO=(sudo)
  "${SUDO[@]}" -v
fi

for command_name in node npm curl install cp mv ln id getent grep sed tail; do
  require_command "${command_name}"
done

[[ -f "${REPO_ROOT}/package.json" ]] || fail "未找到 package.json：${REPO_ROOT}"
[[ -f "${SCRIPT_DIR}/${APP_NAME}.service" ]] || fail "未找到 systemd unit"
"${SUDO[@]}" test -f "${ENV_FILE}" \
  || fail "请先把 quote-agent.env.example 复制并填写为 ${ENV_FILE}"

"${SUDO[@]}" grep -Fqx "DATABASE_PATH=/var/lib/zhongjing/db/quote-agent.sqlite" "${ENV_FILE}" \
  || fail "DATABASE_PATH 必须指向 /var/lib/zhongjing/db/quote-agent.sqlite"
"${SUDO[@]}" grep -Fqx "UPLOAD_ROOT=/var/lib/zhongjing/uploads" "${ENV_FILE}" \
  || fail "UPLOAD_ROOT 必须指向 /var/lib/zhongjing/uploads"
"${SUDO[@]}" grep -Fqx "UPLOAD_STORAGE_PROVIDER=local" "${ENV_FILE}" \
  || fail "当前版本必须使用 UPLOAD_STORAGE_PROVIDER=local"

bootstrap_token="$("${SUDO[@]}" sed -n 's/^BOOTSTRAP_TOKEN=//p' "${ENV_FILE}" | tail -n 1)"
if [[ -n "${bootstrap_token}" ]]; then
  [[ "${bootstrap_token}" != replace-* ]] \
    || fail "BOOTSTRAP_TOKEN 仍是示例值，请生成真实随机令牌"
  (( ${#bootstrap_token} >= 32 )) \
    || fail "BOOTSTRAP_TOKEN 至少需要 32 个字符"
fi

rate_limit_secret="$(${SUDO[@]} sed -n 's/^RATE_LIMIT_HASH_SECRET=//p' "${ENV_FILE}" | tail -n 1)"
[[ -n "${rate_limit_secret}" ]] \
  || fail "必须配置 RATE_LIMIT_HASH_SECRET"
[[ "${rate_limit_secret}" != replace-* ]] \
  || fail "RATE_LIMIT_HASH_SECRET 仍是示例值，请生成独立随机密钥"
(( ${#rate_limit_secret} >= 32 )) \
  || fail "RATE_LIMIT_HASH_SECRET 至少需要 32 个字符"

node_version="$(node -p 'process.versions.node')"
IFS=. read -r node_major node_minor _ <<< "${node_version}"
if (( node_major < 22 || (node_major == 22 && node_minor < 13) )); then
  fail "Node.js ${node_version} 过旧，需要 >= 22.13.0；建议使用与验收环境一致的 Node 24.x"
fi

[[ -x /usr/local/bin/node22 ]] \
  || fail "systemd service requires /usr/local/bin/node22"
service_node_version="$(/usr/local/bin/node22 -p 'process.versions.node')"
IFS=. read -r service_node_major service_node_minor _ <<< "${service_node_version}"
if (( service_node_major < 22 || (service_node_major == 22 && service_node_minor < 13) )); then
  fail "/usr/local/bin/node22 ${service_node_version} is too old; >= 22.13.0 is required"
fi

if [[ -d "${REPO_ROOT}/.git" && "${ALLOW_DIRTY:-0}" != "1" ]]; then
  git_status="$(git -C "${REPO_ROOT}" status --porcelain)"
  [[ -z "${git_status}" ]] \
    || fail "Git 工作区不是干净状态。请先提交发布版本；紧急情况可显式设置 ALLOW_DIRTY=1"
fi

git_ref="nogit"
if [[ -d "${REPO_ROOT}/.git" ]]; then
  git_ref="$(git -C "${REPO_ROOT}" rev-parse --short=12 HEAD)"
fi
release_id="${RELEASE_ID:-$(date -u +%Y%m%d%H%M%S)-${git_ref}}"
[[ "${release_id}" =~ ^[A-Za-z0-9._-]+$ ]] || fail "RELEASE_ID 只能包含字母、数字、点、下划线和短横线"

release_dir="${RELEASES_DIR}/${release_id}"
staging_dir="${RELEASES_DIR}/.staging-${release_id}"
[[ ! -e "${release_dir}" && ! -e "${staging_dir}" ]] \
  || fail "发布目录已存在：${release_id}"

printf '==> 使用 Node.js %s 在腾讯云 Linux 现场构建\n' "${node_version}"
(
  cd "${REPO_ROOT}"
  export NEXT_TELEMETRY_DISABLED=1
  npm ci --include=dev
  npm test
  npm run typecheck
  npm run lint
  npm run build
)

[[ -f "${REPO_ROOT}/.next/standalone/server.js" ]] \
  || fail "构建未生成 .next/standalone/server.js"
[[ -d "${REPO_ROOT}/.next/static" ]] \
  || fail "构建未生成 .next/static"

if ! getent group "${SERVICE_GROUP}" >/dev/null 2>&1; then
  "${SUDO[@]}" groupadd --system "${SERVICE_GROUP}"
fi
if ! id -u "${SERVICE_USER}" >/dev/null 2>&1; then
  "${SUDO[@]}" useradd \
    --system \
    --gid "${SERVICE_GROUP}" \
    --home-dir "${STATE_ROOT}" \
    --shell /usr/sbin/nologin \
    "${SERVICE_USER}"
fi

"${SUDO[@]}" install -d -o root -g "${SERVICE_GROUP}" -m 0750 \
  "${INSTALL_ROOT}" "${RELEASES_DIR}"
"${SUDO[@]}" install -d -o "${SERVICE_USER}" -g "${SERVICE_GROUP}" -m 0750 \
  "${STATE_ROOT}" "${STATE_ROOT}/db" "${STATE_ROOT}/uploads"
"${SUDO[@]}" install -d -o root -g root -m 0750 "${ENV_DIR}"
"${SUDO[@]}" chmod 0600 "${ENV_FILE}"

printf '==> 组装 standalone 发布目录 %s\n' "${release_dir}"
"${SUDO[@]}" install -d -o root -g "${SERVICE_GROUP}" -m 0750 "${staging_dir}"
"${SUDO[@]}" cp -a "${REPO_ROOT}/.next/standalone/." "${staging_dir}/"
"${SUDO[@]}" install -d -o root -g "${SERVICE_GROUP}" -m 0750 "${staging_dir}/.next"
"${SUDO[@]}" cp -a "${REPO_ROOT}/.next/static" "${staging_dir}/.next/static"
if [[ -d "${REPO_ROOT}/public" ]]; then
  "${SUDO[@]}" install -d -o root -g "${SERVICE_GROUP}" -m 0750 "${staging_dir}/public"
  "${SUDO[@]}" cp -a "${REPO_ROOT}/public/." "${staging_dir}/public/"
fi
"${SUDO[@]}" chown -R root:"${SERVICE_GROUP}" "${staging_dir}"
"${SUDO[@]}" chmod -R g+rX,o-rwx "${staging_dir}"
"${SUDO[@]}" mv "${staging_dir}" "${release_dir}"

"${SUDO[@]}" install -o root -g root -m 0644 \
  "${SCRIPT_DIR}/${APP_NAME}.service" "${SYSTEMD_UNIT}"

previous_release=""
if [[ -L "${CURRENT_LINK}" ]]; then
  previous_release="$(readlink -f -- "${CURRENT_LINK}" || true)"
elif [[ -e "${CURRENT_LINK}" ]]; then
  fail "${CURRENT_LINK} 已存在且不是符号链接，请人工检查后再部署"
fi

next_link="${INSTALL_ROOT}/.current-${release_id}"
"${SUDO[@]}" ln -s "${release_dir}" "${next_link}"
"${SUDO[@]}" mv -Tf "${next_link}" "${CURRENT_LINK}"

"${SUDO[@]}" systemctl daemon-reload
"${SUDO[@]}" systemctl enable "${APP_NAME}.service"
"${SUDO[@]}" systemctl restart "${APP_NAME}.service"

health_ok=0
for _ in $(seq 1 30); do
  if curl -fsS --max-time 3 "http://127.0.0.1:3001/api/health" >/dev/null; then
    health_ok=1
    break
  fi
  sleep 2
done

if (( health_ok == 0 )); then
  printf 'ERROR: 新版本健康检查失败，正在恢复上一版本\n' >&2
  "${SUDO[@]}" journalctl -u "${APP_NAME}.service" -n 80 --no-pager >&2 || true
  if [[ -n "${previous_release}" && -d "${previous_release}" ]]; then
    rollback_link="${INSTALL_ROOT}/.rollback-${release_id}"
    "${SUDO[@]}" ln -s "${previous_release}" "${rollback_link}"
    "${SUDO[@]}" mv -Tf "${rollback_link}" "${CURRENT_LINK}"
    "${SUDO[@]}" systemctl restart "${APP_NAME}.service"
  else
    "${SUDO[@]}" systemctl stop "${APP_NAME}.service"
  fi
  exit 1
fi

printf '\n部署成功：%s\n' "${release_dir}"
printf '本机健康检查：'
curl -fsS "http://127.0.0.1:3001/api/health"
printf '\n\n下一步：按 DEPLOY-TENCENT.md 配置独立 beta 域名和 Nginx；现有静态站尚未被修改。\n'
