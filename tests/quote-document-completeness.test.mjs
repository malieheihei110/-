import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { Document, Packer, Paragraph, TextRun } from "docx";
import Docxtemplater from "docxtemplater";
import PizZip from "pizzip";
import {
  findBusinessPlaceholderIssues,
  findDocxCompletenessIssues,
  findTemplateDataIssues,
} from "../lib/quote/document-completeness.ts";

test("formal DOCX completeness gate reports residual business placeholders", async () => {
  const document = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            children: [
              new TextRun("甲方：{customer"),
              new TextRun("Name}"),
            ],
          }),
          new Paragraph("项目地址：待确认"),
          new Paragraph("实施范围：待正式方案确认"),
          new Paragraph("联系人：XXXXX"),
          new Paragraph("联系电话：＿ ＿ ＿ ＿"),
        ],
      },
    ],
  });

  const issues = findDocxCompletenessIssues(await Packer.toBuffer(document));

  assert.ok(
    issues.some((issue) => issue.includes("{customerName}")),
    issues.join("\n"),
  );
  assert.ok(issues.some((issue) => issue.includes("待确认")), issues.join("\n"));
  assert.ok(
    issues.some((issue) => issue.includes("待正式方案确认")),
    issues.join("\n"),
  );
  assert.ok(issues.some((issue) => issue.includes("XXXXX")), issues.join("\n"));
  assert.ok(
    issues.some((issue) => issue.includes("下划线")),
    issues.join("\n"),
  );
});

test("formal DOCX completeness gate accepts a fully populated document", async () => {
  const document = new Document({
    sections: [
      {
        children: [
          new Paragraph("甲方：斯拓恩（广州）新能源有限公司"),
          new Paragraph("项目地址：广州市"),
          new Paragraph("含税总价：人民币贰拾万元整"),
        ],
      },
    ],
  });

  assert.deepEqual(
    findDocxCompletenessIssues(await Packer.toBuffer(document)),
    [],
  );
});

test("business completeness gate does not treat 等待确认 as a placeholder", () => {
  assert.deepEqual(
    findBusinessPlaceholderIssues("收到资料后等待甲方确认开工日期"),
    [],
  );
  assert.ok(
    findBusinessPlaceholderIssues("项目地址待甲方确认").some((issue) =>
      issue.includes("待甲方确认"),
    ),
  );
});

test("template data gate names unknown variables, empty fields and empty sections", () => {
  const tagInventory = {
    document: {
      target: "word/document.xml",
      tags: {
        customerName: {},
        requirements: {},
        unknownField: {},
        lineItems: {
          itemName: {},
          note: {},
        },
        scopeItems: {
          name: {},
        },
      },
    },
    headers: [
      {
        target: "word/header1.xml",
        tags: {
          projectAddress: {},
        },
      },
    ],
  };
  const issues = findTemplateDataIssues(tagInventory, {
    customerName: "斯拓恩（广州）新能源有限公司",
    requirements: "",
    projectAddress: null,
    lineItems: [{ itemName: "职业卫生现状评价", note: "" }],
    scopeItems: [],
  });

  assert.ok(
    issues.some((issue) => issue.includes("未知变量 {unknownField}")),
    issues.join("\n"),
  );
  assert.ok(
    issues.some((issue) => issue.includes("空字段 {requirements}")),
    issues.join("\n"),
  );
  assert.ok(
    issues.some((issue) => issue.includes("空字段 {projectAddress}")),
    issues.join("\n"),
  );
  assert.ok(
    issues.some((issue) => issue.includes("空字段 {lineItems[1].note}")),
    issues.join("\n"),
  );
  assert.ok(
    issues.some((issue) => issue.includes("空段 {#scopeItems}")),
    issues.join("\n"),
  );
});

test("template data gate consumes Docxtemplater's real tag inventory", async () => {
  const document = new Document({
    sections: [
      {
        children: [
          new Paragraph("{customerName}"),
          new Paragraph("{#scopeItems}{name}{/scopeItems}"),
        ],
      },
    ],
  });
  const template = new Docxtemplater(
    new PizZip(await Packer.toBuffer(document)),
    {
      paragraphLoop: true,
      linebreaks: true,
    },
  );

  const issues = findTemplateDataIssues(template.getTags(), {
    customerName: "",
    scopeItems: [],
  });
  assert.deepEqual(issues, [
    "空字段 {customerName}",
    "空段 {#scopeItems}",
  ]);
});

test("template data gate allows false to hide a real optional section", async () => {
  const document = new Document({
    sections: [
      {
        children: [
          new Paragraph("{#showSchedule}{scheduleText}{/showSchedule}"),
        ],
      },
    ],
  });
  const template = new Docxtemplater(
    new PizZip(await Packer.toBuffer(document)),
    {
      paragraphLoop: true,
      linebreaks: true,
    },
  );

  assert.deepEqual(
    findTemplateDataIssues(template.getTags(), { showSchedule: false }),
    [],
  );
});

test("formal issuance wires completeness checks to the quote-version snapshot", () => {
  const documentSource = readFileSync(
    new URL("../lib/server/quote-document.ts", import.meta.url),
    "utf8",
  );
  const issueSource = readFileSync(
    new URL("../app/api/quotes/[id]/issue/route.ts", import.meta.url),
    "utf8",
  );

  assert.match(documentSource, /findTemplateDataIssues\(tagInventory, data\)/);
  assert.match(documentSource, /findDocxCompletenessIssues\(bytes\)/);
  for (const field of [
    "requirements",
    "projectProfile",
    "scopeItems",
    "deliverables",
    "schedule",
    "assumptions",
    "exclusions",
    "paymentTerms",
  ]) {
    assert.match(documentSource, new RegExp(`\\b${field}\\b`), field);
  }
  assert.match(documentSource, /assertQuoteBusinessDataComplete\(data\)/);
  assert.match(issueSource, /scope_json AS scopeJson/);
});
