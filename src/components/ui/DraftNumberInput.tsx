"use client";

import { useRef, useState } from "react";
import { Input } from "@/components/ui/input";

type InputProps = React.ComponentProps<typeof Input>;

interface DraftNumberInputProps
  extends Omit<InputProps, "defaultValue" | "onChange" | "type" | "value"> {
  value: number;
  onValueChange: (value: number) => void;
  /** 直接写入模型的尺寸在失焦或回车时只提交一次。 */
  commitOnBlur?: boolean;
}

export function DraftNumberInput({
  value,
  onValueChange,
  commitOnBlur = false,
  onKeyDown,
  onFocus,
  onBlur,
  ...props
}: DraftNumberInputProps) {
  const editStart = useRef<number | null>(null);
  // null 表示未在编辑，此时直接显示外部值；非 null 时保留用户正在输入的文本。
  const [draft, setDraft] = useState<string | null>(null);
  const displayValue = draft ?? String(value);

  function commit(input: HTMLInputElement) {
    const start = editStart.current;
    editStart.current = null;
    // 参数被外部替换后，不用旧输入覆盖新值。步长只影响微调，不截断手填精度。
    if (start !== value) return;
    const { valueAsNumber: next, validity } = input;
    if (Number.isFinite(next) && next !== value && !validity.rangeUnderflow && !validity.rangeOverflow) {
      onValueChange(next);
    }
  }

  return (
    <Input
      {...props}
      type="number"
      value={displayValue}
      onFocus={(event) => {
        setDraft(String(value));
        onFocus?.(event);
      }}
      onChange={(event) => {
        const nextDraft = event.currentTarget.value;
        setDraft(nextDraft);
        if (commitOnBlur) {
          editStart.current ??= value;
          return;
        }
        if (nextDraft.trim() === "") return;
        const nextValue = Number(nextDraft);
        if (Number.isFinite(nextValue)) {
          onValueChange(nextValue);
        }
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!commitOnBlur || event.defaultPrevented || event.nativeEvent.isComposing) return;
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Escape") editStart.current = null;
        else commit(event.currentTarget);
        event.currentTarget.blur();
      }}
      onBlur={(event) => {
        setDraft(null);
        if (commitOnBlur) commit(event.currentTarget);
        onBlur?.(event);
      }}
    />
  );
}
