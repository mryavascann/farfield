/** The timing of the story: how one movement of the wheel, the touchpad or a finger becomes one step. */

/** How long a scene takes to change, and how long the new one stays at least, in milliseconds. */
export const MOVE = 900;
export const READ = 350;
/** A pause this long ends one movement of the wheel; what comes after it is the next. */
export const QUIET = 180;
/** Less than this, in pixels, is a finger that rests on the touchpad. */
const ENOUGH = 10;
/** How far a finger has to go on the screen for a step. */
export const SWIPE = 28;

/**
 * Reads the turns of a wheel or a touchpad. However hard and however long one movement is, it asks for
 * one step; its tail asks for nothing. A movement that begins while a scene still changes waits until
 * the scene can be left, and counts if it is still going on then.
 */
export class Turns {
  private last = -Infinity;
  private sum = 0;
  private used = false;

  /** -1 or 1 for a step, 'mine' for the rest of a movement that has made its step, 0 for nothing yet. */
  turn(delta: number, now: number, free: boolean): -1 | 0 | 1 | 'mine' {
    if (now - this.last > QUIET || (Math.abs(delta) > 3 && delta * this.sum < 0)) {
      this.sum = 0;
      this.used = false;
    }
    this.last = now;
    this.sum += delta;
    if (this.used) return 'mine';
    if (!free || Math.abs(this.sum) < ENOUGH) return 0;
    this.used = true;
    return this.sum > 0 ? 1 : -1;
  }

  /** The movement that is on its way has done its work, whatever that was. */
  spend(now: number): void {
    this.last = now;
    this.sum = 0;
    this.used = true;
  }
}
