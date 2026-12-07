"use client";
import type { ComponentProps } from "react";
import { ArrowUpRight } from "lucide-react";
import { cn } from "../lib/cn";
import { geometry, type ControlGeometry } from "../lib/control";
import { clearPointerLight, trackPointerLight } from "../lib/pointer-light";
import { Spinner } from "./spinner";

export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
export type ButtonProps = ComponentProps<"button"> &
  ControlGeometry & {
    variant?: ButtonVariant;
    /** Square control for a single icon. Give it an aria-label. */
    icon?: boolean;
    busy?: boolean;
  };

// The surface role is what themes style: primary is an action, the rest are controls.
const surface = { primary: "action", secondary: "control", danger: "control", quiet: undefined } as const;

export function Button({
  variant = "primary",
  icon = false,
  busy = false,
  size,
  compact,
  className,
  children,
  disabled,
  type = "button",
  onPointerMove,
  onPointerLeave,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      {...geometry({ size, compact })}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={cn("ui-control ui-button", className)}
      data-variant={variant}
      data-icon={icon || undefined}
      data-ui-surface={surface[variant]}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        trackPointerLight(event);
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        clearPointerLight(event);
      }}
    >
      {busy ? <Spinner /> : null}
      <span className="ui-button-content">{children}</span>
    </button>
  );
}

/** Button with a travelling arrow, for navigation that leaves the current view. */
export function ArrowAction({ children, ...props }: ButtonProps) {
  return (
    <Button {...props}>
      {children}
      <span className="ui-arrow" aria-hidden="true">
        <ArrowUpRight />
        <ArrowUpRight />
      </span>
    </Button>
  );
}
