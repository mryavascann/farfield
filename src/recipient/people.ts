import { PRACTICE_STORAGE_KEY } from '../shared/practice';
import { createRecipientStorage, STORAGE_KEY, type RegistrationNetwork, type StorageAccess } from './storage';

/** The second person of the two-tab demo. The first person's record stays where it always was. */
export const SECOND_STORAGE_KEY = `${STORAGE_KEY}/second-person`;
const SHOWN_KEY = `${STORAGE_KEY}/shown`;

export type Person = 'first' | 'second';

/**
 * The saved key on this device and, in the hosted demo, one more person next to it. Each has a
 * storage key of its own: nothing written, replaced or restored for one can reach the other. The
 * practice phone holds one person, and neither of these two.
 */
export function createPeople(getStorage: () => StorageAccess, network: RegistrationNetwork, demo: boolean, practice = false) {
  const first = createRecipientStorage(getStorage, network, practice ? PRACTICE_STORAGE_KEY : undefined);
  const second = demo ? createRecipientStorage(getStorage, network, SECOND_STORAGE_KEY) : undefined;
  const exists = () => second?.status === 'corrupt' || !!second?.load();
  let shown: Person = 'first';
  try {
    // Pressing the button without creating a key leaves nobody to show: open on the first person.
    if (exists() && getStorage().getItem(SHOWN_KEY) === 'second') shown = 'second';
  } catch { /* Storage cannot be read. */ }

  return {
    get shown() { return shown; },
    get storage() { return shown === 'second' && second ? second : first; },
    get hasSecond() { return exists(); },
    show(person: Person): void {
      shown = person;
      try { getStorage().setItem(SHOWN_KEY, person); } catch { /* The choice lasts until the page closes. */ }
    },
  };
}
