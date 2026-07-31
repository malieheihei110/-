#!/usr/bin/env bash
set -euo pipefail

APP_NAME="zhongjing-quote"
STATE_ROOT="/var/lib/zhongjing"
DATABASE_PATH="${STATE_ROOT}/db/quote-agent.sqlite"
UPLOAD_ROOT="${STATE_ROOT}/uploads"
BACKUP_ROOT="/var/backups/zhongjing"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
QUIESCE_SERVICE="${QUIESCE_SERVICE:-1}"

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "缺少命令：$1"
}

(( EUID == 0 )) || fail "请使用 sudo 运行备份脚本"
for command_name in sqlite3 tar sha256sum find date install readlink grep mv rm systemctl; do
  require_command "${command_name}"
done

[[ "${DATABASE_PATH}" == /* && "${DATABASE_PATH}" != "/" ]] \
  || fail "DATABASE_PATH 必须是安全的绝对文件路径"
[[ "${UPLOAD_ROOT}" == /* && "${UPLOAD_ROOT}" != "/" ]] \
  || fail "UPLOAD_ROOT 必须是安全的绝对目录"
[[ "${BACKUP_ROOT}" == /* && "${BACKUP_ROOT}" != "/" ]] \
  || fail "BACKUP_ROOT 必须是安全的绝对目录"
[[ "${BACKUP_ROOT}" != *"'"* && "${BACKUP_ROOT}" != *$'\n'* ]] \
  || fail "BACKUP_ROOT 不能包含单引号或换行"
[[ "${BACKUP_RETENTION_DAYS}" =~ ^[1-9][0-9]*$ ]] \
  || fail "BACKUP_RETENTION_DAYS 必须是正整数"
[[ "${QUIESCE_SERVICE}" == "0" || "${QUIESCE_SERVICE}" == "1" ]] \
  || fail "QUIESCE_SERVICE 只能是 0 或 1"
[[ -f "${DATABASE_PATH}" ]] || fail "SQLite 数据库不存在：${DATABASE_PATH}"
[[ -d "${UPLOAD_ROOT}" ]] || fail "上传目录不存在：${UPLOAD_ROOT}"

install -d -o root -g root -m 0700 "${BACKUP_ROOT}"
backup_root_real="$(readlink -f -- "${BACKUP_ROOT}")"
upload_root_real="$(readlink -f -- "${UPLOAD_ROOT}")"
[[ -n "${backup_root_real}" && "${backup_root_real}" != "/" ]] \
  || fail "无法确认 BACKUP_ROOT 的安全路径"
[[ "${backup_root_real}" != "${upload_root_real}" && \
   "${backup_root_real}" != "${upload_root_real}/"* ]] \
  || fail "BACKUP_ROOT 不能位于上传目录内"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup_dir="${backup_root_real}/${timestamp}"
staging_dir="${backup_root_real}/.staging-${timestamp}-$$"
[[ ! -e "${backup_dir}" && ! -e "${staging_dir}" ]] \
  || fail "同名备份已存在，请稍后重试：${timestamp}"
install -d -o root -g root -m 0700 "${staging_dir}"

service_was_active=0
restart_service_on_exit() {
  status=$?
  if (( service_was_active == 1 )); then
    systemctl start "${APP_NAME}.service" || status=1
  fi
  if [[ -d "${staging_dir}" ]]; then
    rm -rf -- "${staging_dir}"
  fi
  exit "${status}"
}
trap restart_service_on_exit EXIT

if [[ "${QUIESCE_SERVICE}" == "1" ]] && systemctl is-active --quiet "${APP_NAME}.service"; then
  service_was_active=1
  printf '==> 暂停 %s，生成数据库与文件的一致备份\n' "${APP_NAME}"
  systemctl stop "${APP_NAME}.service"
fi

database_backup="${staging_dir}/quote-agent.sqlite"
sqlite3 "${DATABASE_PATH}" \
  ".timeout 10000" \
  ".backup '${database_backup}'"
sqlite3 "${database_backup}" "PRAGMA quick_check;" | grep -Fqx "ok" \
  || fail "SQLite 备份 quick_check 未通过"

archive_subdirectory() {
  local source_name="$1"
  local archive_path="$2"
  if [[ -d "${UPLOAD_ROOT}/${source_name}" ]]; then
    tar -C "${UPLOAD_ROOT}" -czf "${archive_path}" -- "${source_name}"
  else
    tar -czf "${archive_path}" --files-from /dev/null
  fi
}

archive_subdirectory "uploads" "${staging_dir}/uploads.tar.gz"
archive_subdirectory "generated" "${staging_dir}/generated-documents.tar.gz"
tar -tzf "${staging_dir}/uploads.tar.gz" >/dev/null
tar -tzf "${staging_dir}/generated-documents.tar.gz" >/dev/null

(
  cd "${staging_dir}"
  {
    printf 'created_at_utc=%s\n' "${timestamp}"
    printf 'database_source=%s\n' "${DATABASE_PATH}"
    printf 'uploads_source=%s/uploads\n' "${UPLOAD_ROOT}"
    printf 'generated_documents_source=%s/generated\n' "${UPLOAD_ROOT}"
    printf '\nSHA256\n'
    sha256sum quote-agent.sqlite uploads.tar.gz generated-documents.tar.gz
  } > MANIFEST.txt
)

mv "${staging_dir}" "${backup_dir}"

if (( service_was_active == 1 )); then
  systemctl start "${APP_NAME}.service"
  service_was_active=0
  bash "${SCRIPT_DIR}/health-check.sh" "http://127.0.0.1:3001"
fi

find "${backup_root_real}" \
  -mindepth 1 -maxdepth 1 -type d \
  -name '20??????T??????Z' \
  -mtime "+${BACKUP_RETENTION_DAYS}" \
  -print -exec rm -rf -- {} +

trap - EXIT
printf '备份完成：%s\n' "${backup_dir}"
printf '保留策略：删除超过 %s 天的同格式时间戳备份。\n' "${BACKUP_RETENTION_DAYS}"
