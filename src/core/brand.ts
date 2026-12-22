/**
 * The product name, in one place. Pages, scripts and generated documents read it
 * from here. Protocol identifiers that carry the name (the attestation domain, the
 * token and backup prefixes) are constants in their own modules because changing
 * them changes the wire format.
 */
export const PRODUCT_NAME = 'Farfield';
export const SITE_URL = 'https://www.farfield.cash';
/** One real run, screen by screen, for when the live test network cannot complete one. */
export const RECORDED_PAGE = 'recorded.html';
/** Public repository address for the demo site's "Run it locally" links. Empty hides them. */
export const REPO_URL = '';
