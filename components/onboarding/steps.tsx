import { cn } from "@/lib/utils";

const STEPS = [
  { id: "connect", label: "Connect Gmail" },
  { id: "personal-info", label: "Personal info" },
  { id: "discovery", label: "Discover cards" },
  { id: "dashboard", label: "Done" },
];

export function StepsBar({ current }: { current: string }) {
  const idx = STEPS.findIndex((s) => s.id === current);
  return (
    <div className="flex items-center gap-2">
      {STEPS.map((s, i) => (
        <div key={s.id} className="flex items-center gap-2">
          <div
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-full text-xs font-medium",
              i < idx
                ? "bg-success text-white"
                : i === idx
                ? "bg-accent text-white"
                : "border border-border text-muted"
            )}
          >
            {i + 1}
          </div>
          <span
            className={cn(
              "text-xs",
              i === idx ? "text-white" : "text-muted"
            )}
          >
            {s.label}
          </span>
          {i < STEPS.length - 1 && (
            <div className="mx-2 h-px w-6 bg-border" />
          )}
        </div>
      ))}
    </div>
  );
}
