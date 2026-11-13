// Process-local memory guard shared by preview, download, and save routes.
// The PostgreSQL quota remains the cross-instance limit.
let activeRenders = 0;
const MAX_CONCURRENT_RENDERS = 2;

export function acquireGraphicRenderSlot(): (() => void) | null {
  if (activeRenders >= MAX_CONCURRENT_RENDERS) return null;
  activeRenders += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeRenders -= 1;
  };
}
