CREATE TABLE "sensitive_lexicon" (
  "user_id" text PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "builtin_enabled" integer NOT NULL DEFAULT 1,
  "words" text NOT NULL DEFAULT '[]'
);
