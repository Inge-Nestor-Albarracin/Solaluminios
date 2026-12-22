-- Colours that only accessories use (requested by the user on 22/12/2026):
-- Anolok and N/A. Profiles never offer nor accept them. Existing colours,
-- stock and prices do not change.
ALTER TABLE "finishes" ADD COLUMN "accessoriesOnly" BOOLEAN NOT NULL DEFAULT false;

INSERT INTO "finishes" (id, code, description, "accessoriesOnly", active, "createdAt", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'ANOLOK', 'Anolok', true, true, now(), now()),
  (gen_random_uuid()::text, 'N/A', 'No aplica', true, true, now(), now())
ON CONFLICT (code) DO UPDATE SET "accessoriesOnly" = true, "updatedAt" = now();
