import "server-only";

import path from "node:path";

export function uploadRoot(): string {
  const configured = process.env.UPLOAD_ROOT?.trim();
  if (configured) {
    if (!path.isAbsolute(configured)) {
      throw new Error("UPLOAD_ROOT must be an absolute path");
    }
    return path.resolve(/*turbopackIgnore: true*/ configured);
  }
  return path.join(
    /*turbopackIgnore: true*/ process.cwd(),
    "data",
    "uploads",
  );
}

export function resolveStoredObject(
  objectKey: string,
  expectedPrefix: "uploads" | "generated",
): string | null {
  const prefix = `${expectedPrefix}/`;
  if (!objectKey.startsWith(prefix)) return null;
  const relativePath = objectKey.slice(prefix.length);
  if (!relativePath) return null;
  const root = uploadRoot();
  const target = path.resolve(
    /*turbopackIgnore: true*/ root,
    expectedPrefix,
    relativePath,
  );
  const expectedRoot = path.join(
    /*turbopackIgnore: true*/ root,
    expectedPrefix,
  );
  return target.startsWith(expectedRoot + path.sep) ? target : null;
}

export function generatedObjectKey(
  documentId: string,
  generatedAt: number,
  extension: "docx" | "pdf",
): string {
  const datePath = new Date(generatedAt)
    .toISOString()
    .slice(0, 7)
    .replace("-", "/");
  return `generated/${datePath}/${documentId}.${extension}`;
}
