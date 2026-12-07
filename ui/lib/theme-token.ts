import { useLayoutEffect, useState, type RefObject } from "react";

// One observer for the document: themes change by attribute, not by re-render.
const listeners = new Set<() => void>();
let observer: MutationObserver | undefined;
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!observer && typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(() => listeners.forEach((notify) => notify()));
    observer.observe(document.documentElement, {
      attributes: true,
      subtree: true,
      attributeFilter: ["data-ui-theme", "data-ui-mode"],
    });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      observer?.disconnect();
      observer = undefined;
    }
  };
}

/** True when the active theme sets a material flag (for example --ui-material-pointer) to 1. */
export function useThemeFlag(ref: RefObject<Element | null>, name: `--ui-${string}`) {
  const [enabled, setEnabled] = useState(false);
  useLayoutEffect(() => {
    const read = () => {
      const node = ref.current;
      setEnabled(!!node && getComputedStyle(node).getPropertyValue(name).trim() === "1");
    };
    read();
    return subscribe(read);
  }, [ref, name]);
  return enabled;
}
