"use client";

import * as React from "react";
import { cn } from "../lib/utils.ts";

/**
 * 轻量分段控件，替代上游 BoardUI SegmentedControl。
 * 用原生按钮组实现单选语义，保留上游 selectedKeys / onSelectionChange API。
 */

type SegmentedContextValue = {
  selectedKeys: Set<string>;
  onSelectionChange?: (keys: Set<string>) => void;
};

const SegmentedContext = React.createContext<SegmentedContextValue>({
  selectedKeys: new Set(),
});

function SegmentedControl({
  className,
  selectedKeys,
  defaultSelectedKey,
  onSelectionChange,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  selectedKeys?: Iterable<string>;
  defaultSelectedKey?: string;
  onSelectionChange?: (keys: Set<string>) => void;
}) {
  const [internal, setInternal] = React.useState<Set<string>>(
    () => new Set(defaultSelectedKey === undefined ? [] : [defaultSelectedKey]),
  );
  const controlled = selectedKeys !== undefined;

  return (
    <SegmentedContext.Provider
      value={{
        selectedKeys: controlled ? new Set(selectedKeys) : internal,
        onSelectionChange: (keys) => {
          if (!controlled) setInternal(keys);
          onSelectionChange?.(keys);
        },
      }}
    >
      <div
        data-slot="segmented-control"
        role="radiogroup"
        className={cn(
          "inline-flex w-full items-center gap-0.5 rounded-lg bg-foreground/[0.06] p-0.5 ring-1 ring-border/50 outline-none",
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </SegmentedContext.Provider>
  );
}

function SegmentedControlItem({
  id,
  className,
  children,
  onClick,
  ...props
}: React.ComponentProps<"button"> & { id: string }) {
  const context = React.useContext(SegmentedContext);
  const selected = context.selectedKeys.has(id);

  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-slot="segmented-control-item"
      data-selected={selected ? "" : undefined}
      onClick={(event) => {
        context.onSelectionChange?.(new Set([id]));
        onClick?.(event);
      }}
      className={cn(
        "inline-flex h-7 min-w-0 flex-1 cursor-pointer items-center justify-center rounded-md px-3 text-xs whitespace-nowrap text-muted-foreground outline-none transition-colors hover:bg-card/50 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none",
        selected && "bg-card font-medium text-card-foreground shadow-2xs ring-1 ring-border/30",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export { SegmentedControl, SegmentedControlItem };
