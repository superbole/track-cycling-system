-- Numbers already used in an accepted device proof (#543, SPEC.md 5.2). Each signed request carries
-- a new random number, so a captured proof cannot be sent again. Rows are kept as long as the
-- database: a browser keeps its key across codes, so an old proof must stay refused.
CREATE TABLE DeviceProofNonce (
  nonce TEXT PRIMARY KEY NOT NULL,
  created_at TEXT NOT NULL
) WITHOUT ROWID;
