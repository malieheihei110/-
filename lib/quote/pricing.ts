export type PricingItem = {
  code: string;
  name: string;
  note: string;
  amountFen: number;
};

export const demoPricingItems: PricingItem[] = [
  {
    code: "SITE_SURVEY",
    name: "现场调查与工程分析",
    note: "1次进场",
    amountFen: 1_200_000,
  },
  {
    code: "HAZARD_TESTING",
    name: "危害因素检测与采样",
    note: "按常规点位估算",
    amountFen: 4_000_000,
  },
  {
    code: "REPORT",
    name: "现状评价报告编制",
    note: "含修改与定稿",
    amountFen: 3_000_000,
  },
  {
    code: "REVIEW_AND_DELIVERY",
    name: "技术审核与成果交付",
    note: "电子版及纸质版",
    amountFen: 1_300_000,
  },
];

export function calculateQuoteTotalFen(items: PricingItem[]): number {
  return items.reduce((total, item) => {
    if (!Number.isSafeInteger(item.amountFen) || item.amountFen < 0) {
      throw new Error(`Invalid amount for pricing item ${item.code}`);
    }

    return total + item.amountFen;
  }, 0);
}

export function formatYuan(amountFen: number): string {
  if (!Number.isSafeInteger(amountFen)) {
    throw new Error("Money must be stored as integer fen");
  }

  return (amountFen / 100).toLocaleString("zh-CN");
}
