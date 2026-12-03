"use client";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ToggleGroup } from "radix-ui";
import { geometry, type ControlGeometry } from "../lib/control";

export interface SegmentOption {
  value: string;
  label: ReactNode;
}
/** Spatial selection, Radix roving focus, and an indicator that follows resized labels. */
export function SegmentedControl({
  options,
  value,
  onValueChange,
  label,
  size,
  compact,
  wrap,
}: ControlGeometry & {
  options: readonly SegmentOption[];
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  wrap?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || wrap) return;
    const position = () => {
      const selected = node.querySelector<HTMLElement>(':scope > [data-state="on"]');
      if (!selected || !indicator.current) return;
      indicator.current.style.width = `${selected.offsetWidth}px`;
      indicator.current.style.transform = `translateX(${selected.offsetLeft}px)`;
    };
    position();
    const resize = new ResizeObserver(position);
    resize.observe(node);
    return () => resize.disconnect();
  }, [value, size, compact, wrap]);
  return (
    <ToggleGroup.Root
      ref={root}
      type="single"
      className="ui-control ui-segments"
      data-ui-surface="control"
      {...geometry({ size, compact })}
      data-wrap={wrap || undefined}
      value={value}
      onValueChange={(next) => {
        if (next) onValueChange(next);
      }}
      aria-label={label}
    >
      {wrap ? null : <span ref={indicator} className="ui-segment-indicator" aria-hidden="true" />}
      {options.map((option) => (
        <ToggleGroup.Item key={option.value} value={option.value}>
          {option.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}
