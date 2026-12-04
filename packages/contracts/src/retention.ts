/**
 * How long every Remote store keeps what it records: activity, clips and finished drops on the gateway, and the
 * Mac's own stores. Swift pins the same number by decoding `fixtures/bridge/retention.json`.
 */
export const RETENTION_DAYS = 30;

export const RETENTION_MS = RETENTION_DAYS * 86_400_000;
