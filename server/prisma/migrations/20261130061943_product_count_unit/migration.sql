-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "countUnit" TEXT,
ADD COLUMN     "packSize" DECIMAL(12,3) NOT NULL DEFAULT 1;
