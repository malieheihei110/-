import { readFile } from "node:fs/promises";
import { apiError } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { getSqlite } from "@/lib/server/database";
import { forbidden, notFound } from "@/lib/server/errors";
import { resolveStoredObject } from "@/lib/server/storage";

export const runtime = "nodejs";

type UploadRow = {
  id: string;
  original_name: string;
  object_key: string;
  mime_type: string;
  status: string;
  storage_provider: string;
  created_by: string;
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireUser();
    const { id } = await context.params;
    const database = getSqlite();
    const upload = database.prepare(
      `SELECT id, original_name, object_key, mime_type, status,
              storage_provider, created_by
       FROM uploads WHERE id = ?`,
    ).get(id) as UploadRow | undefined;
    if (!upload || upload.status !== "ready") notFound("文件不存在或尚未就绪");

    const isReferenced = database.prepare(
      `SELECT 1
       WHERE EXISTS (
         SELECT 1 FROM knowledge_items
         WHERE source_upload_id = ? AND status = 'published'
       ) OR EXISTS (
         SELECT 1 FROM document_templates
         WHERE file_upload_id = ? AND is_active = 1
       )`,
    ).get(id, id);
    const canRead =
      actor.role === "admin" || upload.created_by === actor.id || Boolean(isReferenced);
    if (!canRead) forbidden();
    if (upload.storage_provider !== "local") {
      notFound("该文件需要从对象存储下载");
    }
    const target = resolveStoredObject(upload.object_key, "uploads");
    if (!target) notFound("文件存储地址无效");
    const bytes = await readFile(/* turbopackIgnore: true */ target);
    const fallbackName = upload.original_name.replace(/[^A-Za-z0-9._-]/g, "_");
    const encodedName = encodeURIComponent(upload.original_name);

    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": upload.mime_type || "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": `attachment; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
