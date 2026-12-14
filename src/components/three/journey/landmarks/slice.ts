/**
 * Time-slicing for a landmark's build (S1, N13): a long build (Memorial's ~200 ms) in one go drops a frame on the way
 * there. `due()` is true once `budget` ms have passed since the last pause; `pause()` gives the frame back (the next
 * task: scheduler.yield where there is one), then the build carries on exactly where it was. Only *when* it runs
 * changes, never what it builds: the landmark is added to the scene once its build has returned.
 */
export function slicer(budget = 8) {
  let start = performance.now();
  const due = () => performance.now() - start > budget;
  const pause = async () => {
    const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
    await (s?.yield ? s.yield() : new Promise<void>((r) => setTimeout(r, 0)));
    start = performance.now();
  };
  return { due, pause };
}
