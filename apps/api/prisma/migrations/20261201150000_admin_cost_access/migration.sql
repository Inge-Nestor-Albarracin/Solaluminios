-- Limited administrator (docs/administrador-limitado.md): an ADMIN without
-- costAccess does not see purchase values nor the enabled sale prices with
-- their margins, does not authorise manual prices and does not manage
-- administrator accounts. Additive: nobody loses access.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "costAccess" BOOLEAN NOT NULL DEFAULT false;

-- Every administrator that exists today keeps full access (the owner removes
-- it afterwards from the others, in Administración -> Usuarios).
UPDATE "users" SET "costAccess" = true WHERE role = 'ADMIN';

-- Only administrators can have it.
ALTER TABLE "users" ADD CONSTRAINT "users_cost_access_admin_only"
  CHECK (NOT "costAccess" OR role = 'ADMIN');
