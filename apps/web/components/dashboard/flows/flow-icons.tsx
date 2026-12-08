import type { NodeCategory } from "@engage/flows";
import {
  Activity,
  BrainCircuit,
  CalendarClock,
  CircleCheck,
  CircleX,
  ClipboardList,
  Coins,
  Flag,
  Footprints,
  Gauge,
  GitBranch,
  Hourglass,
  LockOpen,
  type LucideIcon,
  Mail,
  MessageCircle,
  MessageSquare,
  PartyPopper,
  ShieldCheck,
  Sparkles,
  Split,
  Store,
  Tag,
  Target,
  Trophy,
  UserPlus,
  Users,
  Workflow,
  Zap,
  Gift,
  Flag as EndFlag,
} from "lucide-react";

/** Icons for live steps; everything else uses its category's icon. */
const BY_NAME: Record<string, LucideIcon> = {
  UserPlus,
  Store,
  GitBranch,
  Gauge,
  Footprints,
  CalendarClock,
  Coins,
  Hourglass,
  Tag,
  Target,
  Flag,
  CircleCheck,
  CircleX,
  ShieldCheck,
  LockOpen,
  PartyPopper,
  Mail,
  MessageSquare,
  MessageCircle,
  Users,
  Split,
};

const BY_CATEGORY: Record<NodeCategory, LucideIcon> = {
  trigger: Zap,
  customer: ClipboardList,
  engagement: Trophy,
  condition: GitBranch,
  reward: Gift,
  communication: MessageCircle,
  automation: Workflow,
  ai: Sparkles,
  analytics: Activity,
  end: EndFlag,
};

export function StepIcon({
  name,
  category,
  className,
}: {
  name: string;
  category: NodeCategory;
  className?: string;
}) {
  const Icon = BY_NAME[name] ?? BY_CATEGORY[category] ?? BrainCircuit;
  return <Icon className={className} aria-hidden />;
}
