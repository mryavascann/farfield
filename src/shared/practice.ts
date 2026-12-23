/**
 * The practice phone: the real recipient page in a frame beside the panel, for someone who has no phone
 * at hand. Its person is kept apart from the people registered in this browser itself.
 */
export const PRACTICE_QUERY = 'practice';
export const PRACTICE_STORAGE_KEY = 'farfield/v1/practice';

export const practiceUrl = (recipientUrl: string): string => `${recipientUrl}?${PRACTICE_QUERY}`;
export const isPractice = (search: string): boolean => new URLSearchParams(search).has(PRACTICE_QUERY);
