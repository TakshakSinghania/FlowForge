import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "./cn";

export const Table = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn("overflow-x-auto", className)}>
    <table className="w-full border-collapse text-left text-[13px]">{children}</table>
  </div>
);
export const Th = ({ className, ...p }: ThHTMLAttributes<HTMLTableCellElement>) => (
  <th {...p} className={cn("h-9 border-b border-line bg-surface-2/40 px-3 text-[11px] font-medium tracking-[0.06em] whitespace-nowrap text-muted uppercase first:pl-4 last:pr-4", className)} />
);
export const Td = ({ className, ...p }: TdHTMLAttributes<HTMLTableCellElement>) => <td {...p} className={cn("h-11 border-b border-line px-3 whitespace-nowrap tabular-nums group-last/row:border-b-0 first:pl-4 last:pr-4", className)} />;
export const Tr = ({ className, ...p }: HTMLAttributes<HTMLTableRowElement>) => <tr {...p} className={cn("group/row transition-colors hover:bg-surface-2/60", className)} />;
