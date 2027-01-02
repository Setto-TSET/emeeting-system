"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** ปุ่มบนแถบล่างของห้องประชุม — ไอคอนอยู่บน ชื่ออยู่ล่าง แบบที่ผู้ใช้ Zoom คุ้น */
export function ToolbarButton({
  icon,
  label,
  count,
  badge = 0,
  danger,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  icon: string;
  label: string;
  /** จำนวนที่บอกไว้เฉย ๆ เช่น คนในห้อง */
  count?: number;
  /** จำนวนที่ต้องกดดู เช่น ข้อความที่ยังไม่อ่าน — ขึ้นเป็นจุดแดง */
  badge?: number;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={badge ? `${label} ${badge}` : label}
      className={cn(
        "relative flex h-14 phone:h-12 min-w-16 phone:min-w-0 phone:flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-xs text-white/90 whitespace-nowrap transition-colors hover:bg-white/10 aria-pressed:bg-white/15 aria-expanded:bg-white/15 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none",
        className
      )}
      {...props}
    >
      <span className="flex items-center gap-1" aria-hidden="true">
        <span className={`material-symbols-outlined fill ${danger ? "text-stage-off" : ""}`}>{icon}</span>
        {count}
      </span>
      <span aria-hidden="true">{label}</span>
      {badge > 0 && (
        <span
          aria-hidden="true"
          className="absolute top-0.5 left-1/2 ml-1.5 min-w-4 rounded-full bg-destructive px-1 text-center text-tiny leading-4 font-semibold text-white"
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </button>
  );
}

/** ปุ่มแดง — ผู้จัดได้เลือกก่อนว่าจบทั้งห้องหรือออกคนเดียว คนอื่นกดแล้วออกเลย */
export function LeaveControl({
  canEnd,
  onLeave,
  onEnd,
  className,
}: {
  canEnd: boolean;
  onLeave: () => void;
  onEnd: () => void;
  className?: string;
}) {
  const style = cn(
    "h-9 shrink-0 rounded-lg bg-destructive px-4 text-sm font-semibold text-white transition-colors hover:bg-destructive/85 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none",
    className
  );
  if (!canEnd) {
    return (
      <button type="button" onClick={onLeave} aria-label="ออกจากห้องประชุม" className={style}>
        ออก
      </button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="จบหรือออกจากการประชุม" className={style}>จบ</DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-auto">
        <DropdownMenuItem variant="destructive" className="min-h-11 font-semibold" onSelect={onEnd}>
          จบการประชุมสำหรับทุกคน
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11" onSelect={onLeave}>
          ออกจากห้อง ให้คนอื่นประชุมต่อ
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
