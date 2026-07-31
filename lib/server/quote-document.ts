import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  PageBreak,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";
import { getSqlite } from "./database";
import { parseStoredJson } from "./quotes";
import { resolveStoredObject } from "./storage";

export type QuoteDocumentLineItem = {
  itemName: string;
  note: string | null;
  amountFen: number;
};

export type QuoteDocumentInput = {
  quoteId: string;
  versionId: string;
  quoteNo: string;
  customerName: string;
  projectAddress: string | null;
  serviceType: string;
  factsJson: string;
  pricingRuleVersion: string;
  documentTemplateVersion: string;
  documentTemplateName: string | null;
  documentTemplateUploadId: string | null;
  documentTemplateContentText: string | null;
  totalAmountFen: number;
  lineItems: QuoteDocumentLineItem[];
};

export type GeneratedQuoteDocument = {
  bytes: Buffer;
  templateIdentifier: string;
};

type UploadRow = {
  originalName: string;
  objectKey: string;
  storageProvider: string;
  status: string;
};

export class QuoteTemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuoteTemplateError";
  }
}

function formatYuan(amountFen: number): string {
  return new Intl.NumberFormat("zh-CN", {
    style: "currency",
    currency: "CNY",
    minimumFractionDigits: amountFen % 100 === 0 ? 0 : 2,
  }).format(amountFen / 100);
}

function formatDate(date = new Date()): string {
  return new Intl.DateTimeFormat("zh-CN", { dateStyle: "long" }).format(date);
}

function paymentAmounts(totalAmountFen: number) {
  const start = Math.floor(totalAmountFen * 0.3);
  const middle = Math.floor(totalAmountFen * 0.4);
  return {
    start,
    middle,
    final: totalAmountFen - start - middle,
  };
}

function workdays(factsJson: string): number {
  const facts = parseStoredJson(factsJson);
  if (facts && typeof facts === "object" && !Array.isArray(facts)) {
    return (facts as Record<string, unknown>).expertReviewMode === "not_required"
      ? 30
      : 35;
  }
  return 35;
}

function templateData(input: QuoteDocumentInput) {
  const payments = paymentAmounts(input.totalAmountFen);
  return {
    companyName:
      process.env.COMPANY_NAME?.trim() || "广东中京检测认证有限公司",
    quoteNo: input.quoteNo,
    quoteDate: formatDate(),
    customerName: input.customerName,
    projectAddress: input.projectAddress || "待甲方确认",
    serviceType: input.serviceType,
    totalAmount: formatYuan(input.totalAmountFen),
    taxRate: "6%",
    workdays: String(workdays(input.factsJson)),
    paymentStart: formatYuan(payments.start),
    paymentMiddle: formatYuan(payments.middle),
    paymentFinal: formatYuan(payments.final),
    pricingRuleVersion: input.pricingRuleVersion,
    templateVersion: input.documentTemplateVersion,
    lineItems: input.lineItems.map((item, index) => ({
      no: index + 1,
      itemName: item.itemName,
      note: item.note || "",
      amount: formatYuan(item.amountFen),
    })),
  };
}

function cell(
  content: string,
  options: { bold?: boolean; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; fill?: string } = {},
) {
  return new TableCell({
    shading: options.fill
      ? { type: ShadingType.CLEAR, fill: options.fill }
      : undefined,
    children: [
      new Paragraph({
        alignment: options.align,
        children: [
          new TextRun({
            text: content,
            bold: options.bold,
            font: "Microsoft YaHei",
            size: 20,
          }),
        ],
      }),
    ],
  });
}

async function buildDefaultDocument(
  input: QuoteDocumentInput,
): Promise<Buffer> {
  const data = templateData(input);
  const payments = paymentAmounts(input.totalAmountFen);
  const rows = [
    new TableRow({
      tableHeader: true,
      children: [
        cell("序号", { bold: true, align: AlignmentType.CENTER, fill: "E8F1EE" }),
        cell("服务内容", { bold: true, fill: "E8F1EE" }),
        cell("含税金额", { bold: true, align: AlignmentType.RIGHT, fill: "E8F1EE" }),
      ],
    }),
    ...input.lineItems.map(
      (item, index) =>
        new TableRow({
          children: [
            cell(String(index + 1), { align: AlignmentType.CENTER }),
            new TableCell({
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: item.itemName,
                      bold: true,
                      font: "Microsoft YaHei",
                      size: 20,
                    }),
                  ],
                }),
                new Paragraph({
                  children: [
                    new TextRun({
                      text: item.note || "",
                      color: "63706C",
                      font: "Microsoft YaHei",
                      size: 17,
                    }),
                  ],
                }),
              ],
            }),
            cell(formatYuan(item.amountFen), { align: AlignmentType.RIGHT }),
          ],
        }),
    ),
  ];
  const customTerms = input.documentTemplateContentText
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const document = new Document({
    creator: data.companyName,
    title: `${input.quoteNo} 职业卫生现状评价报价方案`,
    description: `由中京智价按${input.pricingRuleVersion}价格快照生成`,
    styles: {
      default: {
        document: {
          run: { font: "Microsoft YaHei", size: 21, color: "17211E" },
          paragraph: { spacing: { line: 360, after: 120 } },
        },
      },
      paragraphStyles: [
        {
          id: "Title",
          name: "Title",
          basedOn: "Normal",
          next: "Normal",
          run: {
            font: "Microsoft YaHei",
            size: 52,
            bold: true,
            color: "173F37",
          },
          paragraph: { spacing: { before: 2_400, after: 300 } },
        },
        {
          id: "Heading1",
          name: "Heading 1",
          basedOn: "Normal",
          next: "Normal",
          quickFormat: true,
          run: {
            font: "Microsoft YaHei",
            size: 30,
            bold: true,
            color: "173F37",
          },
          paragraph: {
            spacing: { before: 360, after: 180 },
            border: {
              bottom: {
                color: "173F37",
                style: BorderStyle.SINGLE,
                size: 12,
              },
            },
          },
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1_020, right: 1_020, bottom: 1_020, left: 1_020 },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `${input.quoteNo} · ${input.documentTemplateVersion} · 审批后出具`,
                    color: "63706C",
                    size: 16,
                  }),
                ],
              }),
            ],
          }),
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.LEFT,
            children: [
              new TextRun({
                text: data.companyName,
                bold: true,
                color: "1D5A4E",
                size: 24,
              }),
            ],
          }),
          new Paragraph({
            style: "Title",
            children: [
              new TextRun("职业卫生现状评价"),
              new TextRun({ text: "\n技术服务及报价方案", break: 1 }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: input.customerName,
                size: 30,
                color: "53615D",
              }),
            ],
          }),
          new Paragraph({ spacing: { before: 2_600 } }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [cell("报价编号", { bold: true }), cell(input.quoteNo)],
              }),
              new TableRow({
                children: [
                  cell("项目地址", { bold: true }),
                  cell(input.projectAddress || "待甲方确认"),
                ],
              }),
              new TableRow({
                children: [cell("编制日期", { bold: true }), cell(formatDate())],
              }),
            ],
          }),
          new Paragraph({ children: [new PageBreak()] }),
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            text: "一、项目理解",
          }),
          new Paragraph(
            `受 ${input.customerName} 委托，我方拟提供${input.serviceType}技术服务。工作范围以双方确认的厂区、生产线、区域、岗位、班次、危害因素及检测矩阵为准。`,
          ),
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            text: "二、服务内容与报价",
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            columnWidths: [900, 6_400, 2_100],
            rows,
          }),
          new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { before: 240, after: 240 },
            children: [
              new TextRun({
                text: `合计（含税）：${formatYuan(input.totalAmountFen)}`,
                bold: true,
                size: 30,
                color: "173F37",
              }),
            ],
          }),
          new Paragraph({
            children: [
              new TextRun({
                text: "本报价含6%增值税。专家评审费用仅在实际组织并交付闭环材料时结算；若经确认无需评审，应按已审批版本调整。",
                color: "8A3E2B",
              }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            text: "三、商务与交付条件",
          }),
          new Paragraph(`1. 启动款30%：${formatYuan(payments.start)}`),
          new Paragraph(`2. 中期款40%：${formatYuan(payments.middle)}`),
          new Paragraph(`3. 尾款30%：${formatYuan(payments.final)}`),
          new Paragraph(
            `4. 计划工期：预计${workdays(input.factsJson)}个工作日；甲方资料、现场条件、停产安排、专家排期或主管平台造成的等待时间不计入我方工作周期。`,
          ),
          new Paragraph("5. 报价有效期：自编制之日起30日内有效。"),
          ...(customTerms?.length
            ? [
                new Paragraph({
                  heading: HeadingLevel.HEADING_1,
                  text: "四、企业模板补充条款",
                }),
                ...customTerms.map((line) => new Paragraph(line)),
              ]
            : []),
          new Paragraph({ spacing: { before: 900 } }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  cell("甲方确认（盖章）"),
                  cell(`乙方：${data.companyName}`),
                ],
              }),
            ],
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 500 },
            children: [
              new TextRun({
                text: `本文件由中京智价系统按已审批价格快照生成。规则：${input.pricingRuleVersion}；模板：${input.documentTemplateVersion}。`,
                color: "63706C",
                size: 16,
              }),
            ],
          }),
        ],
      },
    ],
  });
  return Packer.toBuffer(document);
}

async function renderUploadedTemplate(
  input: QuoteDocumentInput,
  upload: UploadRow,
): Promise<Buffer> {
  if (
    upload.status !== "ready" ||
    upload.storageProvider !== "local" ||
    path.extname(upload.originalName).toLowerCase() !== ".docx"
  ) {
    throw new QuoteTemplateError(
      "当前报价绑定的企业模板不是可渲染的DOCX，请重新上传DOCX模板或停用该模板",
    );
  }
  const target = resolveStoredObject(upload.objectKey, "uploads");
  if (!target) {
    throw new QuoteTemplateError("企业模板存储地址无效");
  }
  const bytes = await readFile(/* turbopackIgnore: true */ target);
  try {
    const zip = new PizZip(bytes);
    const template = new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: () => "",
    });
    assertRequiredTemplateTags(template);
    template.render(templateData(input));
    return template.getZip().generate({
      type: "nodebuffer",
      compression: "DEFLATE",
    });
  } catch (error) {
    if (error instanceof QuoteTemplateError) throw error;
    throw new QuoteTemplateError(
      error instanceof Error
        ? `企业DOCX模板渲染失败：${error.message}`
        : "企业DOCX模板渲染失败",
    );
  }
}

function assertRequiredTemplateTags(template: Docxtemplater): void {
  const fullText = template.getFullText();
  for (const requiredTag of [
    "{quoteNo}",
    "{customerName}",
    "{totalAmount}",
    "{#lineItems}",
  ]) {
    if (!fullText.includes(requiredTag)) {
      throw new QuoteTemplateError(
        `企业DOCX模板缺少必需占位符 ${requiredTag}`,
      );
    }
  }
}

function readTemplateUpload(uploadId: string): UploadRow | undefined {
  return getSqlite()
    .prepare(
      `SELECT original_name AS originalName, object_key AS objectKey,
              storage_provider AS storageProvider, status
       FROM uploads WHERE id = ?`,
    )
    .get(uploadId) as UploadRow | undefined;
}

export async function validateQuoteTemplateUpload(
  uploadId: string,
): Promise<void> {
  const upload = readTemplateUpload(uploadId);
  if (!upload) {
    throw new QuoteTemplateError("企业模板文件不存在");
  }
  if (
    upload.status !== "ready" ||
    upload.storageProvider !== "local" ||
    path.extname(upload.originalName).toLowerCase() !== ".docx"
  ) {
    throw new QuoteTemplateError("报价模板必须是已上传完成的DOCX文件");
  }
  const target = resolveStoredObject(upload.objectKey, "uploads");
  if (!target) {
    throw new QuoteTemplateError("企业模板存储地址无效");
  }
  try {
    const bytes = await readFile(/* turbopackIgnore: true */ target);
    const template = new Docxtemplater(new PizZip(bytes), {
      paragraphLoop: true,
      linebreaks: true,
      nullGetter: () => "",
    });
    assertRequiredTemplateTags(template);
  } catch (error) {
    if (error instanceof QuoteTemplateError) throw error;
    throw new QuoteTemplateError(
      error instanceof Error
        ? `无法读取DOCX模板：${error.message}`
        : "无法读取DOCX模板",
    );
  }
}

export async function generateQuoteDocx(
  input: QuoteDocumentInput,
): Promise<GeneratedQuoteDocument> {
  if (!input.documentTemplateUploadId) {
    return {
      bytes: await buildDefaultDocument(input),
      templateIdentifier: input.documentTemplateVersion,
    };
  }
  const upload = readTemplateUpload(input.documentTemplateUploadId);
  if (!upload) {
    throw new QuoteTemplateError("报价绑定的企业模板文件不存在");
  }
  return {
    bytes: await renderUploadedTemplate(input, upload),
    templateIdentifier: input.documentTemplateVersion,
  };
}
