import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";

import { cn } from "@/lib/utils";

export interface MultiSelectOption {
  value: number;
  label: string;
}

/**
 * Compact checkbox multi-select. The panel expands inline below the trigger
 * rather than floating, so it is never clipped by a table's scroll container.
 */
export function MultiSelect({
  options,
  value,
  onChange,
  label,
  placeholder = "Select…",
  disabled = false,
  className,
}: {
  options: MultiSelectOption[];
  value: number[];
  onChange: (value: number[]) => void;
  label: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const selectedLabels = options
    .filter((option) => value.includes(option.value))
    .map((option) => option.label);

  return (
    <div
      className={cn("w-full max-w-64", className)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setOpen(false);
      }}
    >
      <button
        type="button"
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-left text-sm shadow-sm transition-colors",
          open && "ring-2 ring-ring ring-offset-2 ring-offset-background",
          disabled && "cursor-not-allowed opacity-50",
        )}
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        aria-haspopup="listbox"
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span
          className={cn(
            "truncate",
            selectedLabels.length === 0 && "text-muted-foreground",
          )}
        >
          {selectedLabels.length > 0 ? selectedLabels.join(", ") : placeholder}
        </span>
        <ChevronDown
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
          aria-hidden
        />
      </button>
      {open ? (
        <div
          id={panelId}
          role="group"
          aria-label={label}
          className="mt-1 max-h-56 space-y-0.5 overflow-auto rounded-md border bg-background p-2 shadow-sm"
        >
          {options.map((option) => {
            const checked = value.includes(option.value);
            return (
              <label
                key={option.value}
                className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-muted/60"
              >
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={checked}
                  disabled={disabled}
                  onChange={() =>
                    onChange(
                      checked
                        ? value.filter((entry) => entry !== option.value)
                        : [...value, option.value],
                    )
                  }
                />
                {option.label}
              </label>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
