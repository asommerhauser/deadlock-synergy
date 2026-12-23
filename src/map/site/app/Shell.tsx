import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function Empty({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-12 text-center text-sm text-muted-foreground">
      <div className="flex size-11 items-center justify-center rounded-md bg-muted">
        <Icon className="size-5" />
      </div>
      {children}
    </div>
  );
}
