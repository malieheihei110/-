export type CompanyResearchSource = {
  url: string;
  title: string;
  snippet: string;
  status: "unverified";
};

function compactText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return null;
  return normalized.slice(0, maxLength);
}

function privateIpv4(hostname: string): boolean {
  const parts = hostname.split(".");
  if (
    parts.length !== 4 ||
    parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)
  ) {
    return false;
  }
  const [first, second] = parts.map(Number);
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    first >= 224
  );
}

export function publicCompanySourceUrl(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 2_048) return false;
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      !hostname ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname === "::1" ||
      hostname === "[::1]" ||
      privateIpv4(hostname)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function resultCandidates(payload: unknown): unknown[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return [];
  }
  const object = payload as Record<string, unknown>;
  if (Array.isArray(object.results)) return object.results;
  if (
    object.webPages &&
    typeof object.webPages === "object" &&
    !Array.isArray(object.webPages) &&
    Array.isArray((object.webPages as Record<string, unknown>).value)
  ) {
    return (object.webPages as Record<string, unknown>).value as unknown[];
  }
  return [];
}

export function parseCompanySearchPayload(
  payload: unknown,
  maxResults: number,
): CompanyResearchSource[] {
  const limit = Math.max(1, Math.min(10, Math.trunc(maxResults)));
  const sources: CompanyResearchSource[] = [];
  const seenUrls = new Set<string>();

  for (const candidate of resultCandidates(payload)) {
    if (
      !candidate ||
      typeof candidate !== "object" ||
      Array.isArray(candidate)
    ) {
      continue;
    }
    const item = candidate as Record<string, unknown>;
    const rawUrl = item.url;
    if (!publicCompanySourceUrl(rawUrl)) continue;
    const title = compactText(item.title ?? item.name, 300);
    const snippet = compactText(
      item.snippet ?? item.content ?? item.description,
      1_000,
    );
    if (!title || !snippet) continue;
    const url = new URL(rawUrl as string).toString();
    if (seenUrls.has(url)) continue;
    seenUrls.add(url);
    sources.push({ url, title, snippet, status: "unverified" });
    if (sources.length >= limit) break;
  }

  return sources;
}
