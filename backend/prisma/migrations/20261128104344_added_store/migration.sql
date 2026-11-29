-- CreateEnum
CREATE TYPE "StoreCustodianType" AS ENUM ('INTERNAL_WAREHOUSE', 'EXTERNAL_PROCESSOR', 'VENDOR', 'TRANSIT');

-- AlterTable
ALTER TABLE "store_inventory" ADD COLUMN     "challanRefId" TEXT,
ADD COLUMN     "custodianId" TEXT,
ADD COLUMN     "custodianType" "StoreCustodianType" NOT NULL DEFAULT 'INTERNAL_WAREHOUSE',
ADD COLUMN     "itemName" TEXT,
ADD COLUMN     "location" TEXT,
ADD COLUMN     "remarks" TEXT,
ADD COLUMN     "specification" TEXT,
ADD COLUMN     "uom" TEXT NOT NULL DEFAULT 'KG';

-- CreateIndex
CREATE INDEX "store_inventory_custodianType_idx" ON "store_inventory"("custodianType");
