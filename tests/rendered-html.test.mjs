import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import {
  calculateQuoteTotalFen,
  demoPricingItems,
  formatYuan,
} from "../lib/quote/pricing.ts";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("https://quote-preview.example/", {
      headers: {
        accept: "text/html",
        host: "quote-preview.example",
        "x-forwarded-host": "quote-preview.example",
        "x-forwarded-proto": "https",
      },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the quotation workbench", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<title>中京智价｜企业报价工作台<\/title>/);
  assert.match(html, /斯拓恩（广州）新能源有限公司/);
  assert.match(html, /职业卫生现状评价/);
  assert.match(html, /95,000/);
  assert.match(html, /还需确认 3 项/);
  assert.match(html, /<button[^>]*disabled[^>]*>[\s\S]*还需确认 3 项/);
  assert.match(html, /AI内容必须经人工复核后对外使用/);
  assert.doesNotMatch(html, /codex-preview|Your site is taking shape/);
});

test("keeps the demo quotation total deterministic in integer fen", () => {
  const totalFen = calculateQuoteTotalFen(demoPricingItems);
  assert.equal(totalFen, 9_500_000);
  assert.equal(formatYuan(totalFen), "95,000");
  assert.throws(
    () =>
      calculateQuoteTotalFen([
        {
          code: "INVALID",
          name: "非法金额",
          note: "",
          amountFen: 1.5,
        },
      ]),
    /Invalid amount/,
  );
});

test("ships product metadata and removes the starter preview", async () => {
  const [layout, page] = await Promise.all([
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(layout, /og\.png/);
  assert.match(layout, /favicon\.png/);
  assert.match(page, /中京智价/);
  assert.doesNotMatch(layout, /codex-preview|Starter Project/);
  await assert.rejects(access(new URL("../app/_sites-preview", import.meta.url)));
});
