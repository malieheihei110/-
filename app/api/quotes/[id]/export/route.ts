import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { apiError, requestId } from "@/lib/server/api";
import { requireUser } from "@/lib/server/auth";
import { writeAudit } from "@/lib/server/audit";
import { getSqlite } from "@/lib/server/database";
import { conflict, notFound } from "@/lib/server/errors";
import {
  assertCanReadQuote,
  parseStoredJson,
  readQuote,
} from "@/lib/server/quotes";
import { resolveStoredObject } from "@/lib/server/storage";

export const runtime = "nodejs";

const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatYuan(amountFen: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: amountFen % 100 === 0 ? 0 : 2,
  }).format(amountFen / 100);
}

function workdays(factsJson: string): number {
  const facts = parseStoredJson(factsJson);
  return facts &&
    typeof facts === "object" &&
    !Array.isArray(facts) &&
    (facts as Record<string, unknown>).expertReviewMode === "not_required"
    ? 30
    : 35;
}

function buildPreviewHtml(input: {
  quoteNo: string;
  customerName: string;
  projectAddress: string | null;
  serviceType: string;
  totalAmountFen: number;
  estimatedWorkdays: number;
  pricingRuleVersion: string;
  documentTemplateVersion: string;
  lineItems: Array<{ itemName: string; note: string | null; amountFen: number }>;
}): string {
  const companyName =
    process.env.COMPANY_NAME?.trim() || "广东中京检测认证有限公司";
  const today = new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "long",
  }).format(new Date());
  const rows = input.lineItems
    .map(
      (item, index) => `
    <tr>
      <td>${index + 1}</td>
      <td><strong>${escapeHtml(item.itemName)}</strong><br><small>${escapeHtml(item.note)}</small></td>
      <td>${escapeHtml(formatYuan(item.amountFen))}</td>
    </tr>`,
    )
    .join("");
  const start = Math.floor(input.totalAmountFen * 0.3);
  const middle = Math.floor(input.totalAmountFen * 0.4);
  const final = input.totalAmountFen - start - middle;

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(input.quoteNo)} 报价预览</title>
<style>
@page{size:A4;margin:18mm}*{box-sizing:border-box}body{font-family:"Microsoft YaHei","Noto Sans CJK SC",sans-serif;color:#17211e;margin:0;font-size:13px;line-height:1.65}.watermark{position:fixed;inset:38% 0;text-align:center;transform:rotate(-24deg);font-size:62px;font-weight:800;color:rgba(180,40,40,.09);pointer-events:none}.cover{min-height:250mm;display:flex;flex-direction:column;justify-content:space-between;padding:18mm 8mm}.brand{font-weight:700;color:#1d5a4e}.cover h1{font-size:30px;margin:40mm 0 8px}.cover h2{font-size:18px;font-weight:500;margin:0;color:#53615d}.meta{border-top:2px solid #1d5a4e;padding-top:18px}.meta div{display:grid;grid-template-columns:100px 1fr;margin:6px 0}.page{page-break-before:always}h2{font-size:21px;color:#173f37;border-bottom:2px solid #173f37;padding-bottom:8px}h3{font-size:15px;margin-top:24px}table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #cbd3cd;padding:10px;vertical-align:top}th{background:#e8f1ee;text-align:left}th:first-child,td:first-child{width:48px;text-align:center}th:last-child,td:last-child{width:120px;text-align:right;font-variant-numeric:tabular-nums}.total{font-size:20px;font-weight:700;text-align:right;color:#173f37}.note{background:#fbf8f2;border-left:4px solid #ed6c4d;padding:12px 16px}.sign{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:50px}.sign div{border-top:1px solid #7c8985;padding-top:10px}small{color:#63706c}.footer{margin-top:40px;color:#63706c;font-size:11px;text-align:center}
</style></head><body><div class="watermark">预览版 · 未审批出具</div>
<section class="cover"><div class="brand">${escapeHtml(companyName)}</div><div><h1>职业卫生现状评价<br>技术服务及报价方案</h1><h2>${escapeHtml(input.customerName)}</h2></div><div class="meta"><div><b>报价编号</b><span>${escapeHtml(input.quoteNo)}</span></div><div><b>项目地址</b><span>${escapeHtml(input.projectAddress || "待甲方确认")}</span></div><div><b>编制日期</b><span>${escapeHtml(today)}</span></div></div></section>
<section class="page"><h2>一、项目理解</h2><p>受 ${escapeHtml(input.customerName)} 委托，我方拟提供 ${escapeHtml(input.serviceType)} 技术服务。工作范围以双方最终确认的厂区、生产线、区域、岗位、班次、危害因素及检测矩阵为准。</p><h2>二、服务内容与报价</h2><table><thead><tr><th>序号</th><th>服务内容</th><th>含税金额</th></tr></thead><tbody>${rows}</tbody></table><p class="total">合计（含税）：${escapeHtml(formatYuan(input.totalAmountFen))}</p><div class="note">本报价含6%增值税。专家评审费用仅在实际组织并交付闭环材料时结算；若经确认无需评审，应按已审批版本调整。</div><h3>付款建议</h3><ol><li>启动款30%：${escapeHtml(formatYuan(start))}</li><li>中期款40%：${escapeHtml(formatYuan(middle))}</li><li>尾款30%：${escapeHtml(formatYuan(final))}</li></ol><h3>计划工期</h3><p>预计 ${input.estimatedWorkdays} 个工作日。甲方资料、现场条件、停产安排、专家排期或主管平台造成的等待时间不计入我方工作周期。</p><h3>报价有效期</h3><p>自编制之日起30日内有效；范围或工作量变化时，双方应书面确认变更。</p><div class="sign"><div>甲方确认（盖章）</div><div>乙方：${escapeHtml(companyName)}</div></div><p class="footer">预览版不得作为正式报价使用。规则：${escapeHtml(input.pricingRuleVersion)}；模板：${escapeHtml(input.documentTemplateVersion)}。</p></section>
</body></html>`;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireUser();
    const { id } = await context.params;
    const quote = readQuote(id);
    assertCanReadQuote(actor, quote);
    const url = new URL(request.url);
    const preview = url.searchParams.get("preview") === "1";
    const database = getSqlite();

    if (!preview) {
      if (quote.status !== "issued") {
        conflict("报价完成正式出具后才能下载正式文件", "QUOTE_NOT_ISSUED");
      }
      const document = database
        .prepare(
          `SELECT d.id, d.file_name AS fileName,
                  d.object_key AS objectKey, d.sha256, d.size_bytes AS sizeBytes
           FROM generated_documents d
           JOIN quote_versions v ON v.id = d.quote_version_id
           WHERE d.quote_id = ? AND v.version_no = ? AND d.format = 'docx'
           ORDER BY d.generated_at DESC
           LIMIT 1`,
        )
        .get(id, quote.current_version) as
        | {
            id: string;
            fileName: string;
            objectKey: string;
            sha256: string;
            sizeBytes: number;
          }
        | undefined;
      if (!document) notFound("正式报价文件不存在");
      const target = resolveStoredObject(document.objectKey, "generated");
      if (!target) notFound("正式报价文件存储地址无效");
      const bytes = await readFile(/* turbopackIgnore: true */ target);
      if (bytes.byteLength !== document.sizeBytes) {
        conflict("正式报价文件完整性校验失败", "DOCUMENT_SIZE_MISMATCH");
      }
      const actualSha256 = createHash("sha256").update(bytes).digest("hex");
      if (actualSha256 !== document.sha256) {
        conflict("正式报价文件哈希校验失败", "DOCUMENT_HASH_MISMATCH");
      }
      writeAudit({
        quoteId: id,
        actorUserId: actor.id,
        action: "quote.document.download",
        entityType: "generated_document",
        entityId: document.id,
        after: { fileName: document.fileName, sha256: document.sha256 },
        requestId: requestId(request),
      });
      const encodedName = encodeURIComponent(document.fileName);
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Type": DOCX_MIME_TYPE,
          "Content-Length": String(bytes.byteLength),
          "Content-Disposition": `attachment; filename="quote.docx"; filename*=UTF-8''${encodedName}`,
          "X-Content-Type-Options": "nosniff",
          "X-Download-Options": "noopen",
          "Cross-Origin-Resource-Policy": "same-origin",
          "X-Document-SHA256": document.sha256,
        },
      });
    }

    const version = database
      .prepare(
        `SELECT id, total_amount_fen AS totalAmountFen,
                facts_json AS factsJson,
                pricing_rule_version AS pricingRuleVersion,
                document_template_version AS documentTemplateVersion
         FROM quote_versions WHERE quote_id = ? AND version_no = ?`,
      )
      .get(id, quote.current_version) as
      | {
          id: string;
          totalAmountFen: number;
          factsJson: string;
          pricingRuleVersion: string;
          documentTemplateVersion: string;
        }
      | undefined;
    if (!version) conflict("报价版本不存在", "VERSION_MISSING");
    const lineItems = database
      .prepare(
        `SELECT item_name AS itemName, note, amount_fen AS amountFen
         FROM quote_line_items
         WHERE quote_version_id = ?
         ORDER BY sort_order`,
      )
      .all(version.id) as Array<{
      itemName: string;
      note: string | null;
      amountFen: number;
    }>;
    const html = buildPreviewHtml({
      quoteNo: quote.quote_no,
      customerName: quote.customer_name,
      projectAddress: quote.project_address,
      serviceType: quote.service_type,
      totalAmountFen: version.totalAmountFen,
      estimatedWorkdays: workdays(version.factsJson),
      pricingRuleVersion: version.pricingRuleVersion,
      documentTemplateVersion: version.documentTemplateVersion,
      lineItems,
    });
    return new Response(html, {
      status: 200,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": "inline",
        "Content-Security-Policy": PREVIEW_CSP,
        "Referrer-Policy": "no-referrer",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
