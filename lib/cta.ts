import { cn } from "@/lib/utils";

export type CtaVariant = "primary" | "secondary" | "ghost" | "inverse";
export type CtaSize = "sm" | "md" | "lg";

const variants: Record<CtaVariant, string> = {
  primary:
    "bg-violet text-white hover:bg-violet-deep shadow-[0_0_0_1px_rgb(123_97_255),0_8px_24px_-8px_rgb(123_97_255/0.7)]",
  secondary:
    "text-current ring-1 ring-inset ring-current/20 hover:bg-current/[0.06]",
  ghost: "text-current hover:bg-current/[0.06]",
  inverse: "bg-ink text-paper hover:bg-ink/85",
};

const sizes: Record<CtaSize, string> = {
  sm: "h-8 px-3.5 text-[13px]",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-6 text-[15px]",
};

export function ctaClasses(variant: CtaVariant = "primary", size: CtaSize = "md") {
  return cn(
    "inline-flex select-none items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap transition-[background-color,box-shadow,transform] duration-200 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet disabled:pointer-events-none disabled:opacity-50",
    variants[variant],
    sizes[size],
  );
}
