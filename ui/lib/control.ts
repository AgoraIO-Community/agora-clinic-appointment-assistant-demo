/** Geometry shared by every control. Omit both to keep the theme's default. */
export interface ControlGeometry {
  size?: "sm" | "md" | "lg";
  compact?: boolean;
}
export const geometry = ({ size, compact }: ControlGeometry) => ({
  "data-size": size,
  "data-compact": compact || undefined,
});
