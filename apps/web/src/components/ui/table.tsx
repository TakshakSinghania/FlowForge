import type { HTMLAttributes, ReactNode, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "./cn";

export const Table = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cn("overflow-x-auto", className)}>
    <table className="w-full border-collapse text-left text-[14px]">{children}</table>
  </div>
);
export const Th = ({ className, ...p }: ThHTMLAttributes<HTMLTableCellElement>) => (
  <th {...p} className={cn("h-9 border-b-2 border-fg/80 px-3 text-[13px] font-semibold whitespace-nowrap text-muted first:pl-5 last:pr-5", className)} />
);
export const Td = ({ className, ...p }: TdHTMLAttributes<HTMLTableCellElement>) => <td {...p} className={cn("h-13 border-b border-line px-3 whitespace-nowrap tabular-nums group-last/row:border-b-0 first:pl-5 last:pr-5", className)} />;
export const Tr = ({ className, ...p }: HTMLAttributes<HTMLTableRowElement>) => <tr {...p} className={cn("group/row transition-colors hover:bg-surface-2", className)} />;
