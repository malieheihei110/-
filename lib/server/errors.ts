export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly headers?: HeadersInit,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function badRequest(message: string, code = "BAD_REQUEST"): never {
  throw new HttpError(400, code, message);
}

export function unauthorized(message = "请先登录"): never {
  throw new HttpError(401, "UNAUTHORIZED", message);
}

export function forbidden(message = "当前账号没有执行此操作的权限"): never {
  throw new HttpError(403, "FORBIDDEN", message);
}

export function notFound(message = "记录不存在"): never {
  throw new HttpError(404, "NOT_FOUND", message);
}

export function conflict(message: string, code = "CONFLICT"): never {
  throw new HttpError(409, code, message);
}

export function tooManyRequests(
  message: string,
  retryAfterSeconds: number,
  code = "RATE_LIMITED",
): never {
  throw new HttpError(429, code, message, {
    "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))),
  });
}
