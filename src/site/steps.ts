/** The timing of the story: how one movement of the wheel, the touchpad or a finger becomes one step. */

/** How long a scene takes to change, and how long the new one stays at least, in milliseconds. */
export const MOVE = 900;
export const READ = 350;
/** A movement that simply goes on makes its next step this long after its last one. */
export const AGAIN = 1_500;
/** A pause this long ends one movement of the wheel; what comes after it is the next. */
export const QUIET = 180;
/** Less than this, in pixels, is a finger that rests on the touchpad. */
const ENOUGH = 10;
/** How far a finger has to go on the screen for a step. */
export const SWIPE = 28;

/** The strength of a movement is how far it went within this time. Shorter, and single events would show. */
const SPAN = 300;
/** Whether it fades is seen by its strength this long ago. */
const AGO = 500;

/**
 * Reads the turns of a wheel or a touchpad. One throw asks for one step, however hard it is, and its
 * fading tail asks for nothing. A new throw into that tail is a new movement. Whoever keeps turning goes
 * on through the story, one step every `AGAIN` milliseconds. A movement that begins while a scene still
 * changes waits until the scene can be left, and counts if it is still going on then.
 */
export class Turns {
  private last = -Infinity;
  private sum = 0;
  private used = false;
  /** When this movement made its step, and what came in the last moments: when, and how far. */
  private since = -Infinity;
  private moves: [at: number, far: number][] = [];
  /** How strong it was at most since its step, and how weak it has become after that. */
  private top = 0;
  private low = 0;

  /** -1 or 1 for a step, 'mine' for the rest of a movement that has made its step, 0 for nothing yet. */
  turn(delta: number, now: number, free: boolean): -1 | 0 | 1 | 'mine' {
    if (now - this.last > QUIET || (Math.abs(delta) > 3 && delta * this.sum < 0)) {
      this.sum = 0;
      this.used = false;
      this.moves = [];
    }
    this.last = now;
    this.sum += delta;
    this.moves.push([now, Math.abs(delta)]);
    while (this.moves[0]![0] <= now - AGO - SPAN) this.moves.shift();
    if (this.used) this.used = !(this.thrownAgain(now) || this.goesOn(now));
    if (this.used) return 'mine';
    if (!free || Math.abs(this.sum) < ENOUGH) return 0;
    this.made(now);
    return this.sum > 0 ? 1 : -1;
  }

  /** The movement that is on its way has done its work, whatever that was. */
  spend(now: number): void {
    this.last = now;
    this.sum = 0;
    this.moves = [];
    this.made(now);
  }

  private made(now: number): void {
    this.used = true;
    this.since = now;
    this.top = 0;
    this.low = 0;
  }

  private strength(until: number): number {
    return this.moves.reduce((sum, [at, far]) => (at > until - SPAN && at <= until ? sum + far : sum), 0);
  }

  /** It had faded to half and comes back twice as strong: another throw. A throw that only grows is still the same one. */
  private thrownAgain(now: number): boolean {
    const strong = this.strength(now);
    if (now - this.since < SPAN || strong > this.top) {
      this.top = Math.max(this.top, strong);
      this.low = this.top;
      return false;
    }
    this.low = Math.min(this.low, strong);
    return this.low <= this.top / 2 && strong >= this.low * 2 + 40;
  }

  /** The scene has been read, and the movement is about as strong as it was. */
  private goesOn(now: number): boolean {
    if (now - this.since < AGAIN) return false;
    const strong = this.strength(now);
    return strong >= Math.max(30, this.top * 0.75) || strong >= Math.max(80, this.strength(now - AGO) * 0.85);
  }
}
