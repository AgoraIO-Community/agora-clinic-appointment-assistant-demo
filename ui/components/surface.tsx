"use client";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type AriaRole,
  type ComponentProps,
  type CSSProperties,
} from "react";
import { cn } from "../lib/cn";
import { clearPointerLight, trackPointerLight } from "../lib/pointer-light";
import { useThemeFlag } from "../lib/theme-token";

/**
 * What a surface is for. Themes style the role, never the component:
 * panel = resting content, control = editable or secondary, action = primary,
 * inverse = generated result, overlay = floats above the page.
 */
export type SurfaceRole = "panel" | "control" | "action" | "inverse" | "overlay";

// Geometry only: channel ramps bend the sampled backdrop toward a neutral core.
export function makeDisplacementMap(width: number, height: number, radius: number) {
  const inset = 2;
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="r" x1="1" x2="0" y1="0" y2="0" gradientUnits="objectBoundingBox"><stop stop-color="#000"/><stop offset="1" stop-color="#f00"/></linearGradient><linearGradient id="b" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#000"/><stop offset="1" stop-color="#00f"/></linearGradient></defs><rect width="100%" height="100%" fill="#000"/><rect width="100%" height="100%" rx="${radius}" fill="url(#r)"/><rect width="100%" height="100%" rx="${radius}" fill="url(#b)" style="mix-blend-mode:difference"/><rect x="${inset}" y="${inset}" width="${width - 2 * inset}" height="${height - 2 * inset}" rx="${Math.max(0, radius - inset)}" fill="#808080" fill-opacity=".96" style="filter:blur(8px)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(source)}`;
}

const canRefract = () =>
  typeof CSS !== "undefined" &&
  CSS.supports("backdrop-filter", "url(#a)") &&
  /Chrome\//.test(navigator.userAgent);

/**
 * A themed container. In Basic it is a bordered box; a theme may frost it,
 * refract through it or give it grain without the caller changing anything.
 */
export function Surface({
  role = "panel",
  ariaRole,
  className,
  style,
  children,
  onPointerMove,
  onPointerLeave,
  ref: forwardedRef,
  ...props
}: Omit<ComponentProps<"div">, "role"> & {
  role?: SurfaceRole;
  /** `role` names the material, so the ARIA role of the element goes here. */
  ariaRole?: AriaRole;
}) {
  const id = `ui-surface-${useId().replace(/[^a-z0-9]/gi, "")}`;
  const ref = useRef<HTMLDivElement>(null);
  const attachRef = useCallback(
    (node: HTMLDivElement | null) => {
      ref.current = node;
      if (typeof forwardedRef === "function") return forwardedRef(node);
      if (forwardedRef) forwardedRef.current = node;
    },
    [forwardedRef],
  );
  // Only a theme that asks for refraction pays for the filter, and only Chromium
  // renders an SVG filter inside backdrop-filter; elsewhere the theme's frost stays.
  const refract = useThemeFlag(ref, "--ui-material-refraction") && canRefract();
  const [map, setMap] = useState("");
  useEffect(() => {
    const node = ref.current;
    if (!refract || !node || !("ResizeObserver" in window)) return setMap("");
    const observer = new ResizeObserver(() => {
      const width = Math.max(8, Math.round(node.offsetWidth));
      const height = Math.max(8, Math.round(node.offsetHeight));
      const radius = parseFloat(getComputedStyle(node).borderRadius) || 12;
      setMap(makeDisplacementMap(width, height, radius));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [refract]);
  return (
    <div
      {...props}
      ref={attachRef}
      role={ariaRole}
      className={cn("ui-surface", className)}
      data-ui-surface={role}
      style={
        {
          "--ui-surface-filter": map ? `url("#${id}") blur(5px) saturate(1.4)` : undefined,
          ...style,
        } as CSSProperties
      }
      onPointerMove={(event) => {
        onPointerMove?.(event);
        trackPointerLight(event);
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        clearPointerLight(event);
      }}
    >
      {refract ? (
        <svg className="ui-surface-defs" aria-hidden="true">
          <defs>
            <filter id={id} x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
              <feImage href={map || undefined} x="0" y="0" width="100%" height="100%" preserveAspectRatio="none" result="map" />
              {(
                [
                  ["-50", "1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0", "red"],
                  ["-47", "0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0", "green"],
                  ["-44", "0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0", "blue"],
                ] as const
              ).map(([scale, values, result]) => [
                <feDisplacementMap key={`${result}-d`} in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="B" scale={scale} result={`${result}-raw`} />,
                <feColorMatrix key={`${result}-m`} in={`${result}-raw`} type="matrix" values={values} result={result} />,
              ])}
              <feBlend in="red" in2="green" mode="screen" result="rg" />
              <feBlend in="rg" in2="blue" mode="screen" result="rgb" />
              <feGaussianBlur in="rgb" stdDeviation="0.7" />
            </filter>
          </defs>
        </svg>
      ) : null}
      {children}
    </div>
  );
}
