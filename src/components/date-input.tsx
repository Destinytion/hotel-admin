"use client";

import { X } from "@phosphor-icons/react";
import { useRef, type ComponentProps } from "react";
import { Button, Input, cx } from "./ui";

type DateInputProps = Omit<ComponentProps<"input">, "type" | "value" | "defaultValue" | "onChange" | "ref"> & {
  value: string;
  onValueChange: (value: string) => void;
  clearLabel: string;
};

export function DateInput({ value, onValueChange, clearLabel, className, ...props }: DateInputProps) {
  const input = useRef<HTMLInputElement>(null);

  return (
    <div className="flex min-w-0 items-center gap-1">
      {/* An empty date shows as "dd-----yyyy" on Android and as nothing on an iPhone; on a phone it says what to do instead. */}
      <div className="relative min-w-0 flex-1">
        <Input
          {...props}
          ref={input}
          type="date"
          className={cx("min-w-0", !value && "max-md:text-transparent", className)}
          value={value}
          onChange={(event) => onValueChange(event.currentTarget.value)}
        />
        {value ? null : (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-[16px] text-fg-3 md:hidden">
            Pick a date
          </span>
        )}
      </div>
      {value && !props.disabled && !props.readOnly ? (
        <Button
          variant="ghost"
          aria-label={clearLabel}
          aria-controls={props.id}
          className="w-11 px-0 md:w-9 pointer-coarse:h-11 pointer-coarse:w-11"
          onClick={(event) => {
            onValueChange("");
            if (event.detail === 0) input.current?.focus();
          }}
        >
          <X size={16} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}
