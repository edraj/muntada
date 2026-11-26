// Limits of dmart queries shared by every module that reads through the client.

/** Shortnames per `filter_shortnames` query: lookups by name are read in chunks of this many. */
export const NAMES_CHUNK = 500;
