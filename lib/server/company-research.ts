import "server-only";

import {
  parseCompanySearchPayload,
  type CompanyResearchSource,
} from "@/lib/ai/company-research";

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1_048_576;
const DEFAULT_RESULT_LIMIT = 5;

type CompanySearchProvider = "bing" | "custom_json";

export type CompanyResearchResult = {
  status: "succeeded" | "unavailable" | "failed";
  provider: CompanySearchProvider | null;
  query: string;
  sources: CompanyResearchSource[];
  requiresHumanConfirmation: true;
  message: string;
};

type CompanySearchConfig = {
  provider: CompanySearchProvider;
  apiKey: string;
  endpoint: string;
};

function unavailable(
  query: string,
  provider: CompanySearchProvider | null,
  message: string,
): CompanyResearchResult {
  return {
    status: "unavailable",
    provider,
    query,
    sources: [],
    requiresHumanConfirmation: true,
    message,
  };
}

function configuredProvider(): CompanySearchProvider | null {
  const value = process.env.COMPANY_SEARCH_PROVIDER?.trim().toLowerCase();
  if (value === "bing" || value === "custom_json") return value;
  return null;
}

function configuredEndpoint(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const endpoint = new URL(value);
    const loopbackHttp =
      endpoint.protocol === "http:" &&
      ["localhost", "127.0.0.1", "::1", "[::1]"].includes(endpoint.hostname);
    if (
      (endpoint.protocol !== "https:" && !loopbackHttp) ||
      endpoint.username ||
      endpoint.password ||
      endpoint.hash
    ) {
      return null;
    }
    return endpoint.toString();
  } catch {
    return null;
  }
}

function readConfig(query: string):
  | { config: CompanySearchConfig }
  | { result: CompanyResearchResult } {
  const provider = configuredProvider();
  if (!provider) {
    return {
      result: unavailable(
        query,
        null,
        "企业公开信息检索尚未配置，请设置检索服务商后重试。",
      ),
    };
  }

  const apiKey = process.env.COMPANY_SEARCH_API_KEY?.trim();
  const endpoint = configuredEndpoint(
    process.env.COMPANY_SEARCH_BASE_URL?.trim(),
  );
  if (!apiKey || !endpoint) {
    return {
      result: unavailable(
        query,
        provider,
        "企业公开信息检索配置不完整，请检查服务地址和密钥。",
      ),
    };
  }
  return { config: { provider, apiKey, endpoint } };
}

function requestFor(
  config: CompanySearchConfig,
  query: string,
): { url: string; init: RequestInit } {
  const url = new URL(config.endpoint);
  url.searchParams.set("q", query);
  url.searchParams.set("count", String(DEFAULT_RESULT_LIMIT));

  if (config.provider === "bing") {
    url.searchParams.set("responseFilter", "Webpages");
    url.searchParams.set("textDecorations", "false");
    url.searchParams.set("textFormat", "Raw");
    return {
      url: url.toString(),
      init: {
        method: "GET",
        headers: {
          "Ocp-Apim-Subscription-Key": config.apiKey,
          Accept: "application/json",
        },
      },
    };
  }

  return {
    url: url.toString(),
    init: {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        Accept: "application/json",
      },
    },
  };
}

export async function researchCompanyPublicInfo(
  companyName: string,
): Promise<CompanyResearchResult> {
  const query = `${companyName} 公司 官网 工商 公开信息`;
  const state = readConfig(query);
  if ("result" in state) return state.result;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const request = requestFor(state.config, query);
    const response = await fetch(request.url, {
      ...request.init,
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return {
        status: "failed",
        provider: state.config.provider,
        query,
        sources: [],
        requiresHumanConfirmation: true,
        message: "企业公开信息检索失败，请稍后重试或人工查询。",
      };
    }

    const raw = await response.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_RESPONSE_BYTES) {
      throw new Error("company search response too large");
    }
    const sources = parseCompanySearchPayload(
      JSON.parse(raw),
      DEFAULT_RESULT_LIMIT,
    );
    return {
      status: "succeeded",
      provider: state.config.provider,
      query,
      sources,
      requiresHumanConfirmation: true,
      message: sources.length
        ? "检索结果来自公开网页，尚未核验，请人工确认后再用于报价。"
        : "未找到可用的公开网页结果，请人工补充企业资料。",
    };
  } catch {
    return {
      status: "failed",
      provider: state.config.provider,
      query,
      sources: [],
      requiresHumanConfirmation: true,
      message: "企业公开信息检索失败，请稍后重试或人工查询。",
    };
  } finally {
    clearTimeout(timeout);
  }
}
