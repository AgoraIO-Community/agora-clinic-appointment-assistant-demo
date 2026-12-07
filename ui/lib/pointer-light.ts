import type { PointerEvent } from "react";

/** Themes that set --ui-material-pointer: 1 read these two variables for edge light. */
export function trackPointerLight(event: PointerEvent<HTMLElement>) {
  const node = event.currentTarget;
  if (event.defaultPrevented || event.pointerType !== "mouse") return;
  if (node.dataset.uiPointer === undefined) {
    const style = getComputedStyle(node);
    node.dataset.uiPointer =
      style.getPropertyValue("--ui-material-pointer").trim() === "1" &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "on"
        : "off";
  }
  if (node.dataset.uiPointer !== "on") return;
  const rect = node.getBoundingClientRect();
  node.style.setProperty("--ui-pointer-x", `${((event.clientX - rect.left) / rect.width) * 100}%`);
  node.style.setProperty("--ui-pointer-y", `${((event.clientY - rect.top) / rect.height) * 100}%`);
}
export function clearPointerLight(event: PointerEvent<HTMLElement>) {
  const node = event.currentTarget;
  delete node.dataset.uiPointer; // re-read the theme on the next entry
  node.style.removeProperty("--ui-pointer-x");
  node.style.removeProperty("--ui-pointer-y");
}
