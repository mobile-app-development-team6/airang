/**
 * Waits for work, but not longer than the given time, and never throws. The
 * work itself is not cancelled: it carries on after the wait is over.
 */
export async function within(
  work: Promise<unknown>,
  milliseconds: number,
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    work.catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, milliseconds);
    }),
  ]);
  clearTimeout(timer);
}
