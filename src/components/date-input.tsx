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
      <Input
        {...props}
        ref={input}
        type="date"
        className={cx("min-w-0 flex-1", className)}
        value={value}
        onChange={(event) => onValueChange(event.currentTarget.value)}
      />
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
