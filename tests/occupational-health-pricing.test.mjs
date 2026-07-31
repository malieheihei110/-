import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateOccupationalHealthQuote,
  occupationalHealthCatalogV1,
} from "../lib/quote/occupational-health.ts";

test("calculates the reviewed occupational-health proposal at 95,000 yuan", () => {
  const result = calculateOccupationalHealthQuote({
    expertReviewMode: "conditional",
  });

  assert.equal(occupationalHealthCatalogV1.length, 7);
  assert.equal(result.totalAmountFen, 9_500_000);
  assert.equal(result.estimatedWorkdays, 35);
  assert.deepEqual(
    result.paymentMilestones.map((item) => item.amountFen),
    [2_850_000, 3_800_000, 2_850_000],
  );
});

test("deducts expert-review fees when review is confirmed unnecessary", () => {
  const result = calculateOccupationalHealthQuote({
    expertReviewMode: "not_required",
  });

  assert.equal(result.totalAmountFen, 8_900_000);
  assert.equal(result.estimatedWorkdays, 30);
  assert.equal(
    result.lineItems.some((item) => item.code === "EXPERT_REVIEW"),
    false,
  );
});

test("keeps manual adjustments auditable", () => {
  const result = calculateOccupationalHealthQuote({
    manualAdjustments: [
      {
        code: "EXTRA_SCOPE",
        name: "新增检测范围",
        amountFen: 150_000,
        reason: "新增一条生产线，经甲方书面确认",
      },
    ],
  });

  assert.equal(result.totalAmountFen, 9_650_000);
  assert.equal(result.lineItems.at(-1)?.source, "manual_adjustment");
  assert.equal(
    result.paymentMilestones.reduce((sum, item) => sum + item.amountFen, 0),
    result.totalAmountFen,
  );
});

test("honors an independently confirmed 200,000 yuan target total", () => {
  const result = calculateOccupationalHealthQuote({
    expertReviewMode: "conditional",
    targetTotalAmountFen: 20_000_000,
    pricingAdjustmentReason: "客户书面确认本项目含税目标价为20万元",
  });

  assert.equal(result.ruleBaseTotalAmountFen, 9_500_000);
  assert.equal(result.targetTotalAmountFen, 20_000_000);
  assert.equal(result.totalAmountFen, 20_000_000);
  assert.equal(
    result.lineItems.reduce((sum, item) => sum + item.amountFen, 0),
    20_000_000,
  );
  assert.equal(result.pricingAdjustment?.amountFen, 10_500_000);
  assert.equal(
    result.lineItems.at(-1)?.source,
    "target_total_adjustment",
  );
  assert.match(
    result.lineItems.at(-1)?.settlementNote ?? "",
    /客户书面确认/,
  );
  assert.equal(
    result.paymentMilestones.reduce((sum, item) => sum + item.amountFen, 0),
    20_000_000,
  );
});

test("keeps a below-baseline target exact without negative persisted line items", () => {
  const result = calculateOccupationalHealthQuote({
    expertReviewMode: "conditional",
    targetTotalAmountFen: 8_000_000,
    pricingAdjustmentReason: "商务审批确认优惠后含税总价",
  });

  assert.equal(result.ruleBaseTotalAmountFen, 9_500_000);
  assert.equal(result.totalAmountFen, 8_000_000);
  assert.equal(
    result.lineItems.reduce((sum, item) => sum + item.amountFen, 0),
    8_000_000,
  );
  assert.ok(result.lineItems.every((item) => item.amountFen >= 0));
  assert.equal(result.pricingAdjustment?.amountFen, -1_500_000);
});

test("requires an auditable reason for an independently requested target", () => {
  assert.throws(
    () =>
      calculateOccupationalHealthQuote({
        targetTotalAmountFen: 20_000_000,
      }),
    /pricingAdjustmentReason/,
  );
  assert.throws(
    () =>
      calculateOccupationalHealthQuote({
        targetTotalAmountFen: 0,
        pricingAdjustmentReason: "无效目标",
      }),
    /targetTotalAmountFen/,
  );
});

test("rejects negative, unaudited or unsafe adjustments", () => {
  assert.throws(
    () =>
      calculateOccupationalHealthQuote({
        manualAdjustments: [
          {
            code: "DISCOUNT",
            name: "折扣",
            amountFen: -100_000,
            reason: "",
          },
        ],
      }),
    /safe integer amount in fen/,
  );

  assert.throws(
    () =>
      calculateOccupationalHealthQuote({
        manualAdjustments: [
          {
            code: "BROKEN",
            name: "非法金额",
            amountFen: 1.5,
            reason: "测试",
          },
        ],
      }),
    /safe integer amount in fen/,
  );
});
