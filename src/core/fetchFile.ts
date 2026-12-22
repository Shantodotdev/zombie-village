/** Runs something that asks for a file, and tries again if it did not come. */
export async function insist<T>(ask: () => Promise<T>): Promise<T> {
  for (const wait of [200, 700, 1800]) {
    try {
      return await ask();
    } catch (err) {
      // the server answered: it is not there, and asking again will not help
      if ((err as { response?: Response })?.response) throw err;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  return ask();
}

/** One lost request must not leave the game without its ground or its houses. */
export async function fetchFile(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  return insist(() => fetch(url, init));
}
