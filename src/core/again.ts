/** Asking the network when it drops an answer, gives none, or this computer has another time. Browser-safe. */
import type { rpc } from '@stellar/stellar-sdk';

/** The longest wait for one answer. */
const ANSWER_MS = 20_000;
/** The second time a slow network gets longer. */
const SLOW_ANSWER_MS = 30_000;
/** The pauses before a read is repeated. */
const PAUSES = [1_000, 2_000];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The answer to a request, or an error when none comes. */
export function answer<T>(request: Promise<T>, ms = ANSWER_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The network request timed out')), ms); });
  return Promise.race([request, silence]).finally(() => clearTimeout(timer));
}

/** A read changes nothing, so it is repeated when it fails: two times at most, and once when no answer comes at all. */
export async function readAgain<T>(read: () => Promise<T>): Promise<T> {
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      return await answer(read(), attempt ? SLOW_ANSWER_MS : ANSWER_MS);
    } catch (e) {
      const pause = PAUSES[attempt];
      if (pause === undefined || Date.now() - started > 2 * ANSWER_MS) throw e;
      await sleep(pause);
    }
  }
}

const VALID_SECONDS = 120;
/** A right clock is a few seconds ahead of the last closed ledger, never this far behind it. */
const CLOCK_BEHIND_SECONDS = 30;
/** A node can lag, so only a clock that is far ahead is taken for wrong. */
const CLOCK_AHEAD_SECONDS = 300;

/** How long a transaction built now may wait. The network goes by its own time, so a wrong clock gives way to it. */
export async function validFor(server: rpc.Server, seconds = VALID_SECONDS): Promise<{ minTime: number; maxTime: number }> {
  const here = Math.floor(Date.now() / 1000);
  const there = await answer(server.getLatestLedger(), 5_000).then(({ closeTime }) => Number(closeTime), () => here);
  const wrong = there - here > CLOCK_BEHIND_SECONDS || here - there > CLOCK_AHEAD_SECONDS;
  return { minTime: 0, maxTime: (wrong ? there : here) + seconds };
}
