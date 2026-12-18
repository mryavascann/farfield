import { sha256 } from '@noble/hashes/sha2.js';
import { parseOrgState, STORAGE_KEY, toHex, type OrgState } from './model';

type LoadResult =
  | { status: 'ready'; state: OrgState }
  | { status: 'missing' | 'unavailable' | 'changed' }
  | { status: 'corrupt'; backupKey?: string };

/** A tab may only replace the exact snapshot it loaded or last saved. */
export class PanelStorage {
  private raw: string | null = null;
  result: LoadResult = this.load();

  private load(): LoadResult {
    try {
      this.raw = window.localStorage.getItem(STORAGE_KEY);
      if (this.raw === null) return { status: 'missing' };
      const state = parseOrgState(this.raw);
      if (state) return { status: 'ready', state };
      try {
        const backupKey = STORAGE_KEY + '/corrupt/' + toHex(sha256(new TextEncoder().encode(this.raw)));
        window.localStorage.setItem(backupKey, this.raw);
        return { status: 'corrupt', backupKey };
      } catch {
        return { status: 'corrupt' };
      }
    } catch {
      return { status: 'unavailable' };
    }
  }

  current(): boolean {
    if (this.result.status !== 'missing' && this.result.status !== 'ready') return false;
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === this.raw) return true;
      this.result = { status: 'changed' };
    } catch {
      this.result = { status: 'unavailable' };
    }
    return false;
  }

  save(next: OrgState | null): boolean {
    if (!this.current()) return false;
    try {
      const raw = next && JSON.stringify(next);
      if (raw === null) window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, raw);
      this.raw = raw;
      this.result = next ? { status: 'ready', state: next } : { status: 'missing' };
      return this.current();
    } catch {
      this.result = { status: 'unavailable' };
      return false;
    }
  }
}
