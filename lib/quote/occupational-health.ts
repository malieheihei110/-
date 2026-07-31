export type ExpertReviewMode = "required" | "conditional" | "not_required";

export type PricingCatalogItem = {
  code: string;
  name: string;
  amountFen: number;
  settlementNote: string;
  conditional?: boolean;
};

export type ManualAdjustment = {
  code: string;
  name: string;
  amountFen: number;
  reason: string;
};

export type CalculatedLineItem = PricingCatalogItem & {
  source: "catalog" | "manual_adjustment";
};

export type OccupationalHealthQuoteInput = {
  expertReviewMode?: ExpertReviewMode;
  manualAdjustments?: ManualAdjustment[];
};

export type OccupationalHealthQuoteResult = {
  serviceType: "occupational_health_current_status";
  pricingRuleVersion: "OH-CURRENT-1.0";
  currency: "CNY";
  taxRateBps: 600;
  taxInclusive: true;
  estimatedWorkdays: number;
  lineItems: CalculatedLineItem[];
  totalAmountFen: number;
  paymentMilestones: Array<{
    code: "START" | "MID" | "FINAL";
    label: string;
    percent: 30 | 40;
    amountFen: number;
    trigger: string;
  }>;
  requiredConfirmations: string[];
};

export const occupationalHealthCatalogV1: readonly PricingCatalogItem[] = [
  {
    code: "PROJECT_START",
    name: "项目启动、资料审核与合规路径初筛",
    amountFen: 600_000,
    settlementNote: "含启动会、资料清单和范围确认",
  },
  {
    code: "SURVEY_AND_PLAN",
    name: "现场调查、危害识别与检测方案编制",
    amountFen: 1_000_000,
    settlementNote: "形成双方确认的检测矩阵",
  },
  {
    code: "SAMPLING_AND_LAB",
    name: "现场采样、检测及实验室分析",
    amountFen: 4_500_000,
    settlementNote: "最终点位与样品量以确认矩阵为准",
  },
  {
    code: "REPORT",
    name: "现状评价报告编制与整改建议",
    amountFen: 1_800_000,
    settlementNote: "含征求意见稿和正式版",
  },
  {
    code: "QUALITY_REVIEW",
    name: "内部三级审核、技术审查与质量控制",
    amountFen: 600_000,
    settlementNote: "保留审核与校核记录",
  },
  {
    code: "EXPERT_REVIEW",
    name: "专家评审与整改闭环",
    amountFen: 600_000,
    settlementNote: "仅在实际组织并交付闭环材料时结算",
    conditional: true,
  },
  {
    code: "FILING_AND_DELIVERY",
    name: "网上申报、正式成果制作及装订归档",
    amountFen: 400_000,
    settlementNote: "以主管要求、平台可用及约定份数为准",
  },
] as const;

function assertFen(value: number, field: string, allowNegative = false) {
  if (
    !Number.isSafeInteger(value) ||
    (!allowNegative && value < 0) ||
    (allowNegative && value === 0)
  ) {
    throw new Error(`${field} must be a safe integer amount in fen`);
  }
}

function allocateMilestone(totalFen: number, percent: 30 | 40) {
  return Math.floor((totalFen * percent) / 100);
}

export function calculateOccupationalHealthQuote(
  input: OccupationalHealthQuoteInput = {},
): OccupationalHealthQuoteResult {
  const expertReviewMode = input.expertReviewMode ?? "conditional";
  const catalogItems = occupationalHealthCatalogV1.filter(
    (item) =>
      item.code !== "EXPERT_REVIEW" ||
      expertReviewMode === "required" ||
      expertReviewMode === "conditional",
  );

  const lineItems: CalculatedLineItem[] = catalogItems.map((item) => {
    assertFen(item.amountFen, item.code);
    return { ...item, source: "catalog" };
  });

  for (const adjustment of input.manualAdjustments ?? []) {
    assertFen(adjustment.amountFen, adjustment.code);
    if (!adjustment.code.trim() || !adjustment.name.trim()) {
      throw new Error("Manual adjustment code and name are required");
    }
    if (!adjustment.reason.trim()) {
      throw new Error(`Manual adjustment ${adjustment.code} requires a reason`);
    }
    lineItems.push({
      code: adjustment.code.trim(),
      name: adjustment.name.trim(),
      amountFen: adjustment.amountFen,
      settlementNote: adjustment.reason.trim(),
      source: "manual_adjustment",
    });
  }

  const totalAmountFen = lineItems.reduce(
    (sum, item) => sum + item.amountFen,
    0,
  );
  assertFen(totalAmountFen, "totalAmountFen");

  const startAmountFen = allocateMilestone(totalAmountFen, 30);
  const midAmountFen = allocateMilestone(totalAmountFen, 40);
  const finalAmountFen = totalAmountFen - startAmountFen - midAmountFen;

  return {
    serviceType: "occupational_health_current_status",
    pricingRuleVersion: "OH-CURRENT-1.0",
    currency: "CNY",
    taxRateBps: 600,
    taxInclusive: true,
    estimatedWorkdays: expertReviewMode === "not_required" ? 30 : 35,
    lineItems,
    totalAmountFen,
    paymentMilestones: [
      {
        code: "START",
        label: "启动款",
        percent: 30,
        amountFen: startAmountFen,
        trigger: "合同生效并满足开票或收款条件",
      },
      {
        code: "MID",
        label: "中期款",
        percent: 40,
        amountFen: midAmountFen,
        trigger: "现场检测完成并提交检测结果",
      },
      {
        code: "FINAL",
        label: "尾款",
        percent: 30,
        amountFen: finalAmountFen,
        trigger: "正式成果、闭环材料与申报回执交付",
      },
    ],
    requiredConfirmations: [
      "评价地址与范围",
      "生产线、区域、岗位与班次",
      "危害因素、点位、样品量与检测矩阵",
      "专家评审触发方式",
      "正式成果份数",
      "付款节点与发票信息",
    ],
  };
}
