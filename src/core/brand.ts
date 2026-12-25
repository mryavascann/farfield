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
/** The public repository, which the site's pages link to. Empty hides those links. */
export const REPO_URL = 'https://github.com/mryavascann/farfield';
