-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "customEvents" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "event_types" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "properties" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_types_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_types_organizationId_name_key" ON "event_types"("organizationId", "name");

-- AddForeignKey
ALTER TABLE "event_types" ADD CONSTRAINT "event_types_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

