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
