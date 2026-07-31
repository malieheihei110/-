import PizZip from "pizzip";

type TagMap = Record<string, unknown>;

const WORD_CONTENT_XML =
  /^word\/(?:document|header\d+|footer\d+|footnotes|endnotes|comments)\.xml$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isEmptyValue(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (Array.isArray(value) && value.length === 0) ||
    (typeof value === "string" && value.trim().length === 0)
  );
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function decodeXmlText(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&")
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number(code)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    );
}

function extractWordXmlText(xml: string): string {
  return decodeXmlText(
    xml
      .replace(/<w:tab\b[^>]*\/>/g, "\t")
      .replace(/<w:br\b[^>]*\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, ""),
  );
}

export function extractDocxText(bytes: Buffer | Uint8Array): string {
  const zip = new PizZip(bytes);
  return Object.keys(zip.files)
    .filter((name) => WORD_CONTENT_XML.test(name))
    .sort()
    .map((name) => extractWordXmlText(zip.file(name)?.asText() ?? ""))
    .filter(Boolean)
    .join("\n");
}

export function findBusinessPlaceholderIssues(text: string): string[] {
  const issues: string[] = [];

  for (const match of text.matchAll(/\{[#/^]?\s*[^{}\r\n]{1,80}\}/g)) {
    issues.push(`残留模板变量 ${match[0]}`);
  }
  for (const match of text.matchAll(
    /(?<!等)待(?:填写?|[^，。；;：:\r\n]{0,16}(?:确认|补充|完善|提供|核实|定稿))/g,
  )) {
    issues.push(`未完成内容“${match[0]}”`);
  }
  for (const match of text.matchAll(/[XxＸｘ]{3,}/g)) {
    issues.push(`字母占位符 ${match[0]}`);
  }
  if (/(?:[_＿]\s*){2,}/.test(text)) {
    issues.push("连续下划线占位符");
  }
  for (const match of text.matchAll(/【缺少字段：([^】]+)】/g)) {
    issues.push(`缺少模板字段 {${match[1]}}`);
  }

  return unique(issues);
}

export function findDocxCompletenessIssues(
  bytes: Buffer | Uint8Array,
): string[] {
  return findBusinessPlaceholderIssues(extractDocxText(bytes));
}

function inventoryTagMaps(inventory: unknown): TagMap[] {
  if (!isObject(inventory)) return [];
  const maps: TagMap[] = [];
  const documentTags = isObject(inventory.document)
    ? inventory.document.tags
    : undefined;
  if (isObject(documentTags)) maps.push(documentTags);

  for (const collectionName of ["headers", "footers"] as const) {
    const collection = inventory[collectionName];
    if (!Array.isArray(collection)) continue;
    for (const entry of collection) {
      const tags = isObject(entry) ? entry.tags : undefined;
      if (isObject(tags)) maps.push(tags);
    }
  }

  if (maps.length === 0 && isObject(inventory.tags)) {
    maps.push(inventory.tags);
  }
  return maps;
}

function inspectTags(
  tags: TagMap,
  data: Record<string, unknown>,
  prefix: string,
  issues: string[],
): void {
  for (const [name, nestedTags] of Object.entries(tags)) {
    const path = prefix ? `${prefix}.${name}` : name;
    const exists = Object.hasOwn(data, name);
    if (!exists) {
      issues.push(`未知变量 {${path}}`);
      continue;
    }

    const value = data[name];
    const nested = isObject(nestedTags) && Object.keys(nestedTags).length > 0;
    if (!nested) {
      if (isEmptyValue(value)) issues.push(`空字段 {${path}}`);
      continue;
    }

    if (value === false) continue;

    if (Array.isArray(value)) {
      if (value.length === 0) {
        issues.push(`空段 {#${path}}`);
        continue;
      }
      value.forEach((item, index) => {
        const itemPath = `${path}[${index + 1}]`;
        if (!isObject(item)) {
          issues.push(`空段 {#${itemPath}}`);
          return;
        }
        inspectTags(nestedTags, item, itemPath, issues);
      });
      continue;
    }

    if (!isObject(value)) {
      issues.push(`空段 {#${path}}`);
      continue;
    }
    inspectTags(nestedTags, value, path, issues);
  }
}

export function findTemplateDataIssues(
  inventory: unknown,
  data: Record<string, unknown>,
): string[] {
  const issues: string[] = [];
  for (const tags of inventoryTagMaps(inventory)) {
    inspectTags(tags, data, "", issues);
  }
  return unique(issues);
}
