import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";

import { Icon } from "./Icon";

export interface ThemeToggleProps {
  // "plain" solo icono y nombre (login); "pill" con borde (cabecera)
  variant?: "plain" | "pill";
}

export function ThemeToggle({ variant = "plain" }: ThemeToggleProps) {
  const { isDark, toggleTheme } = useTheme();
  const isPill = variant === "pill";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={`${isDark ? "Dark" : "Light"} theme. Change theme`}
      className={cn(
        "focus-visible:ring-ring/50 flex items-center gap-2 rounded-full outline-none focus-visible:ring-[3px]",
        isPill ? "border-line hover:bg-soft h-9 border px-3 text-[13px]" : "text-sm",
      )}
    >
      <Icon name={isDark ? "moon" : "sun"} size={isPill ? 16 : 18} className="text-brand" />
      {isDark ? "Dark" : "Light"}
    </button>
  );
}
