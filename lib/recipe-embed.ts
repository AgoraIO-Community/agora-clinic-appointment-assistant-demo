// React 19 callback ref. Only the host knows whether it is using the mobile layout.
export function observeRecipePreview(shell: HTMLDivElement | null) {
  if (!shell || window.parent === window || !document.documentElement.hasAttribute('data-recipe-embed')) return;
  if (!document.referrer || typeof ResizeObserver === 'undefined') return;

  const host = new URL(document.referrer).origin;
  if (host === 'null') return;
  const sendHeight = (height: number | null) => {
    window.parent.postMessage({ type: 'agora:recipe-height', height }, host);
  };
  // Measure the shell independently of the iframe so it can shrink again.
  const observer = new ResizeObserver(() => {
    sendHeight(Math.ceil(shell.getBoundingClientRect().height));
  });
  const onLayout = (event: MessageEvent) => {
    if (event.source !== window.parent || event.origin !== host || event.data?.type !== 'agora:recipe-layout') return;
    observer.disconnect();
    const fit = event.data.fit === true;
    shell.toggleAttribute('data-recipe-fit', fit);
    if (fit) observer.observe(shell, { box: 'border-box' });
  };

  window.addEventListener('message', onLayout);
  window.parent.postMessage({ type: 'agora:recipe-ready' }, host);
  return () => {
    window.removeEventListener('message', onLayout);
    observer.disconnect();
    shell.removeAttribute('data-recipe-fit');
    sendHeight(null);
  };
}
