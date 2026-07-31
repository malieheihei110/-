import "server-only";

import { NextResponse } from "next/server";
import { HttpError, badRequest, forbidden } from "./errors";

const DEFAULT_MAX_BODY_BYTES = 1_048_576;

export function apiSuccess<T>(
  data: T,
  init?: { status?: number; headers?: HeadersInit },
): NextResponse {
  return NextResponse.json(
    {
      ok: true,
      data,
    },
    {
      status: init?.status ?? 200,
      headers: {
        "Cache-Control": "no-store",
        ...init?.headers,
      },
    },
  );
}

export function apiError(error: unknown): NextResponse {
  if (error instanceof HttpError) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
        },
      },
      {
        status: error.status,
        headers: {
          "Cache-Control": "no-store",
          ...error.headers,
        },
      },
    );
  }

  console.error("[api] unhandled error", error);
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "服务器暂时无法处理请求",
      },
    },
    {
      status: 500,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

export async function readJsonObject(
  request: Request,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<Record<string, unknown>> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.startsWith("application/json")) {
    badRequest("请求必须使用 application/json", "UNSUPPORTED_CONTENT_TYPE");
  }

  const declaredSize = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredSize) && declaredSize > maxBytes) {
    badRequest("请求内容过大", "BODY_TOO_LARGE");
  }

  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    badRequest("请求内容过大", "BODY_TOO_LARGE");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    badRequest("JSON格式无效", "INVALID_JSON");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    badRequest("请求内容必须是JSON对象", "INVALID_JSON");
  }

  return parsed as Record<string, unknown>;
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) {
    if (process.env.NODE_ENV === "production") {
      forbidden("缺少来源校验信息");
    }
    return;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    forbidden("来源地址无效");
  }

  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const expectedHost = forwardedHost || request.headers.get("host");
  if (!expectedHost || originUrl.host !== expectedHost) {
    forbidden("请求来源与当前站点不一致");
  }

  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  if (forwardedProto && originUrl.protocol !== `${forwardedProto}:`) {
    forbidden("请求协议与当前站点不一致");
  }
}

export function requestId(request: Request): string {
  const incoming = request.headers.get("x-request-id")?.trim();
  if (incoming && /^[A-Za-z0-9._:-]{8,128}$/.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}
