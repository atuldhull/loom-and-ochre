-- FIXTURE — deliberately illegal. "priceMinor" as numeric must fail the column check.
CREATE TABLE "BadTable" (
  "id" uuid PRIMARY KEY,
  "priceMinor" numeric(10,2) NOT NULL
);
