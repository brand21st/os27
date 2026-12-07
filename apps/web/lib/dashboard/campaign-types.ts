import {
  Camera,
  ClipboardList,
  Dices,
  Gift,
  HelpCircle,
  Map as MapIcon,
  MessageSquareText,
  Palette,
  ScanLine,
  Stamp,
  Ticket,
  type LucideIcon,
} from "lucide-react";
import type { CampaignType } from "./contracts";

export interface CampaignTypeInfo {
  type: CampaignType;
  label: string;
  icon: LucideIcon;
  objective: string;
  description: string;
  requires: string[];
  /**
   * Whether the backend engine for this type is implemented. Templates and the wizard only
   * allow live use of types whose engine is live. Flip these as milestones land.
   */
  engineLive: boolean;
  milestone: string;
}

export const CAMPAIGN_TYPES: CampaignTypeInfo[] = [
  {
    type: "treasure_hunt",
    label: "Treasure Hunt",
    icon: MapIcon,
    objective: "Drive footfall across locations",
    description:
      "Customers visit checkpoints across participating businesses, verify each visit and earn points towards rewards.",
    requires: ["Checkpoints", "Verification method", "Points per checkpoint", "Rewards"],
    engineLive: false,
    milestone: "M4",
  },
  {
    type: "scan_and_win",
    label: "Scan & Win",
    icon: ScanLine,
    objective: "Acquire new customers",
    description: "Scan a QR code in store for an instant chance to win a reward.",
    requires: ["QR code", "Win odds", "Reward inventory"],
    engineLive: false,
    milestone: "M5",
  },
  {
    type: "digital_passport",
    label: "Digital Passport",
    icon: Stamp,
    objective: "Drive repeat visits",
    description:
      "Collect a stamp at each verified visit and unlock a reward when the passport is full.",
    requires: ["Locations", "Stamps to complete", "Completion reward"],
    engineLive: false,
    milestone: "M4",
  },
  {
    type: "spin_and_win",
    label: "Spin & Win",
    icon: Dices,
    objective: "Lift sales",
    description:
      "A spin wheel with configurable prizes and odds, gated by a verified purchase or visit.",
    requires: ["Prize table", "Odds", "Eligibility rule"],
    engineLive: false,
    milestone: "Later",
  },
  {
    type: "loyalty",
    label: "Loyalty Rewards",
    icon: Gift,
    objective: "Drive repeat visits",
    description: "Earn points on every verified visit or purchase and redeem them for rewards.",
    requires: ["Points rules", "Reward catalogue"],
    engineLive: false,
    milestone: "M5",
  },
  {
    type: "referral",
    label: "Referral Campaign",
    icon: Ticket,
    objective: "Acquire new customers",
    description:
      "Customers invite friends and both earn rewards when the friend's first visit is verified.",
    requires: ["Referral reward", "Qualifying action"],
    engineLive: false,
    milestone: "Later",
  },
  {
    type: "photo_challenge",
    label: "Photo Challenge",
    icon: Camera,
    objective: "Grow social audience",
    description: "Customers submit photos for a theme; entries are moderated before they count.",
    requires: ["Theme", "Moderation rules", "Storage bucket"],
    engineLive: false,
    milestone: "Later",
  },
  {
    type: "creative_contest",
    label: "Creative Contest",
    icon: Palette,
    objective: "Grow social audience",
    description: "Entries are scored by assigned judges against published criteria.",
    requires: ["Judging criteria", "Judges", "Prizes"],
    engineLive: false,
    milestone: "Later",
  },
  {
    type: "quiz",
    label: "Quiz",
    icon: HelpCircle,
    objective: "Increase engagement",
    description: "Short quizzes that award points for correct answers.",
    requires: ["Questions", "Points per answer"],
    engineLive: false,
    milestone: "Later",
  },
  {
    type: "feedback",
    label: "Customer Feedback",
    icon: MessageSquareText,
    objective: "Collect feedback",
    description: "A short survey after a verified visit, with an optional thank-you reward.",
    requires: ["Questions", "Trigger"],
    engineLive: false,
    milestone: "Later",
  },
  {
    type: "coupon",
    label: "Coupon Campaign",
    icon: ClipboardList,
    objective: "Lift sales",
    description: "Issue single-use coupons and track redemptions at the counter.",
    requires: ["Discount", "Coupon limits", "Redemption locations"],
    engineLive: false,
    milestone: "M5",
  },
];

export const CAMPAIGN_TYPE_BY_ID = Object.fromEntries(
  CAMPAIGN_TYPES.map((t) => [t.type, t]),
) as Record<CampaignType, CampaignTypeInfo>;
