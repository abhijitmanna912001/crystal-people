import { GemIcon } from "lucide-react";

import { cn } from "@/lib/utils";

type BrandMarkProps = {
  /** "inverse" is for the navy panel; "default" is for light surfaces. */
  tone?: "default" | "inverse";
  className?: string;
};

/** Crystal People logo mark and wordmark. Decorative icon, text carries the name. */
export function BrandMark({ tone = "default", className }: BrandMarkProps) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <span
        aria-hidden="true"
        className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground"
      >
        <GemIcon className="size-5" />
      </span>
      <span
        className={cn(
          "text-lg font-semibold tracking-tight",
          tone === "inverse" ? "text-background" : "text-foreground",
        )}
      >
        Crystal People
      </span>
    </div>
  );
}
