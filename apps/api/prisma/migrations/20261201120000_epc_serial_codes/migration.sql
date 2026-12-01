-- Serialized chips remarked from the packing list (China does not encode
-- them): the EPC carries reference, color, origin, profiles per package,
-- print date and a consecutive. These codes translate it. Additive.

-- AlterTable
ALTER TABLE "finishes" ADD COLUMN     "epcCode" TEXT;

-- AlterTable
ALTER TABLE "references" ADD COLUMN     "epcCode" TEXT;

-- CreateTable
CREATE TABLE "epc_origin_codes" (
    "code" TEXT NOT NULL,
    "origin" "MaterialOrigin" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "epc_origin_codes_pkey" PRIMARY KEY ("code")
);

-- CreateIndex
CREATE UNIQUE INDEX "finishes_epcCode_key" ON "finishes"("epcCode");

-- CreateIndex
CREATE UNIQUE INDEX "references_epcCode_key" ON "references"("epcCode");


ALTER TABLE "references" ADD CONSTRAINT "references_epc_code_format" CHECK ("epcCode" IS NULL OR "epcCode" ~ '^[0-9A-F]{6}$');
ALTER TABLE "finishes" ADD CONSTRAINT "finishes_epc_code_format" CHECK ("epcCode" IS NULL OR "epcCode" ~ '^[0-9A-F]{2}$');
ALTER TABLE "epc_origin_codes" ADD CONSTRAINT "epc_origin_codes_format" CHECK ("code" ~ '^[0-9A-F]{2}$');

-- B1 = China (confirmed by the user on 01/12/2026).
INSERT INTO "epc_origin_codes" ("code", "origin", "updatedAt") VALUES ('B1', 'CHINA', CURRENT_TIMESTAMP);
