export const SECTORS = ["technology", "healthcare", "financials", "energy", "industrials", "consumer", "utilities", "materials", "real_estate", "communications", "unknown"] as const;
export type Sector = (typeof SECTORS)[number];

export const EVENTS = ["guidance_raised", "earnings_beat", "regulator_approval", "index_inclusion", "buyback", "contract_win", "legal_win", "upgrade", "dividend_raise", "product_launch", "other_good", "takeover_target", "bad_news", "not_news"] as const;
export type EventKind = (typeof EVENTS)[number];

/** `pull` is how far this kind of news moves the odds before anything else is known. Set by judgement, not fitted. */
export const EVENT_INFO: Record<EventKind, { label: string; pull: number; buyable: boolean }> = {
  guidance_raised: { label: "Outlook raised", pull: 0.65, buyable: true },
  regulator_approval: { label: "Regulator approval", pull: 0.55, buyable: true },
  earnings_beat: { label: "Earnings beat", pull: 0.5, buyable: true },
  index_inclusion: { label: "Joining an index", pull: 0.4, buyable: true },
  buyback: { label: "Share buyback", pull: 0.35, buyable: true },
  contract_win: { label: "Contract won", pull: 0.3, buyable: true },
  legal_win: { label: "Legal win", pull: 0.3, buyable: true },
  upgrade: { label: "Analyst upgrade", pull: 0.1, buyable: true },
  dividend_raise: { label: "Dividend raised", pull: 0.05, buyable: true },
  product_launch: { label: "Product launch", pull: 0, buyable: true },
  other_good: { label: "Other good news", pull: 0, buyable: true },
  takeover_target: { label: "Being taken over", pull: -0.4, buyable: true },
  bad_news: { label: "Bad news", pull: -2, buyable: false },
  not_news: { label: "Not a news event", pull: -2, buyable: false },
};

/** US industry codes (SIC), as the regulator assigns them, mapped to ten sectors. */
export function sectorFromSic(sic: number): Sector {
  const within = (a: number, b: number) => sic >= a && sic <= b;
  if (within(2833, 2836) || within(3841, 3851) || within(8000, 8099) || sic === 8731) return "healthcare";
  if (within(3570, 3579) || within(3660, 3679) || within(7370, 7379) || within(3820, 3829)) return "technology";
  if (within(1300, 1399) || within(2900, 2999) || within(1200, 1299) || within(4610, 4619)) return "energy";
  if (within(4900, 4991)) return "utilities";
  if (within(4800, 4899) || within(2700, 2799) || within(7800, 7841)) return "communications";
  if (within(6500, 6599) || sic === 6798) return "real_estate";
  if (within(6000, 6499) || within(6700, 6799)) return "financials";
  if (within(1000, 1499) || within(2600, 2699) || within(2800, 2899) || within(3200, 3399)) return "materials";
  if (within(2000, 2399) || within(2500, 2599) || within(3000, 3199) || within(5000, 5999) || within(7000, 7299) || within(3630, 3651) || within(7900, 7999) || within(3710, 3716)) return "consumer";
  if (within(1500, 1799) || within(3400, 3999) || within(4000, 4799) || within(7300, 7399) || within(8700, 8799)) return "industrials";
  return "unknown";
}
