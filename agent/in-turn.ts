/** Hace algo de a uno por vez: el que llega mientras hay otro espera a que termine, haya salido bien o mal. */
export function inTurn() {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const done = last.then(task);
    last = done.catch(() => {});
    return done;
  };
}
