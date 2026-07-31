import { badRequest } from "./errors";

export function requiredString(
  value: unknown,
  field: string,
  options: { min?: number; max?: number } = {},
): string {
  if (typeof value !== "string") {
    badRequest(`${field}必须是字符串`);
  }
  const normalized = value.trim();
  const min = options.min ?? 1;
  const max = options.max ?? 255;
  if (normalized.length < min || normalized.length > max) {
    badRequest(`${field}长度必须在${min}到${max}个字符之间`);
  }
  return normalized;
}

export function optionalString(
  value: unknown,
  field: string,
  max = 2_000,
): string | null {
  if (value === undefined || value === null || value === "") return null;
  return requiredString(value, field, { max });
}

export function requiredEmail(value: unknown): string {
  const email = requiredString(value, "email", { max: 254 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    badRequest("email格式无效");
  }
  return email;
}

export function requiredInteger(
  value: unknown,
  field: string,
  options: { min?: number; max?: number } = {},
): number {
  if (!Number.isSafeInteger(value)) {
    badRequest(`${field}必须是安全整数`);
  }
  const numberValue = value as number;
  if (options.min !== undefined && numberValue < options.min) {
    badRequest(`${field}不能小于${options.min}`);
  }
  if (options.max !== undefined && numberValue > options.max) {
    badRequest(`${field}不能大于${options.max}`);
  }
  return numberValue;
}

export function optionalBoolean(value: unknown, field: string): boolean | null {
  if (value === undefined) return null;
  if (typeof value !== "boolean") {
    badRequest(`${field}必须是布尔值`);
  }
  return value;
}

export function enumValue<const T extends readonly string[]>(
  value: unknown,
  field: string,
  allowed: T,
): T[number] {
  if (typeof value !== "string" || !allowed.includes(value)) {
    badRequest(`${field}必须是以下值之一：${allowed.join("、")}`);
  }
  return value as T[number];
}

export function jsonValue(value: unknown, field: string): string {
  if (value === undefined) return "{}";
  try {
    return JSON.stringify(value);
  } catch {
    badRequest(`${field}无法序列化为JSON`);
  }
}

export function pagination(searchParams: URLSearchParams): {
  limit: number;
  offset: number;
} {
  const rawLimit = Number(searchParams.get("limit") ?? "50");
  const rawOffset = Number(searchParams.get("offset") ?? "0");
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) {
    badRequest("limit必须是1到100之间的整数");
  }
  if (!Number.isInteger(rawOffset) || rawOffset < 0) {
    badRequest("offset必须是非负整数");
  }
  return { limit: rawLimit, offset: rawOffset };
}
