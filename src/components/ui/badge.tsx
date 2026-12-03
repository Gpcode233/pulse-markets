import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 h-6 text-[11px] font-medium tracking-[0.02em] uppercase",
  {
    variants: {
      variant: {
        neutral: "bg-white border-line text-ink",
        seafoam: "bg-meadow border-deep-forest/40 text-deep-forest",
        orange: "bg-buttercream border-ink/40 text-ink",
        navy: "bg-ink text-white border-ink",
        danger: "bg-red-50 border-danger/40 text-danger",
      },
    },
    defaultVariants: { variant: "neutral" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
