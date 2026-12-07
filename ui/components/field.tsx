import type { ComponentProps } from "react";
import { CircleAlert } from "lucide-react";
import { cn } from "../lib/cn";

export function Field({
  className,
  orientation = "vertical",
  ...props
}: ComponentProps<"div"> & { orientation?: "vertical" | "horizontal" }) {
  return <div data-orientation={orientation} className={cn("ui-field", className)} {...props} />;
}
export function FieldGroup({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("ui-field-group", className)} {...props} />;
}
export function FieldLabel({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("ui-field-label", className)} {...props} />;
}
export function FieldDescription({ className, ...props }: ComponentProps<"p">) {
  return <p className={cn("ui-field-description", className)} {...props} />;
}
/** Anchored error with explicit recovery text; the field itself is not washed red. */
export function FieldError({ className, children, ...props }: ComponentProps<"p">) {
  return (
    <p role="alert" className={cn("ui-field-error", className)} {...props}>
      <CircleAlert aria-hidden="true" />
      {children}
    </p>
  );
}
export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn("ui-input", className)} data-ui-surface="control" {...props} />;
}
export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn("ui-textarea", className)} data-ui-surface="control" {...props} />;
}
