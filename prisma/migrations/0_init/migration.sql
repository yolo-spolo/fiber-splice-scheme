-- CreateEnum
CREATE TYPE "ClosureStatus" AS ENUM ('DRAFT', 'IN_PROGRESS', 'DONE');

-- CreateEnum
CREATE TYPE "CableOwnership" AS ENUM ('OURS', 'FOREIGN');

-- CreateEnum
CREATE TYPE "FiberStatus" AS ENUM ('FREE', 'SPLICED', 'TRANSIT', 'DAMAGED');

-- CreateEnum
CREATE TYPE "SpliceKind" AS ENUM ('FUSION', 'MECHANICAL', 'PIGTAIL', 'SPLITTER', 'TRANSIT');

-- CreateEnum
CREATE TYPE "ShareMode" AS ENUM ('READ', 'EDIT');

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "customer" TEXT,
    "address" TEXT,
    "contract" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Closure" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'МУФТА',
    "model" TEXT,
    "status" "ClosureStatus" NOT NULL DEFAULT 'DRAFT',
    "city" TEXT,
    "street" TEXT,
    "house" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Closure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClosureEvent" (
    "id" TEXT NOT NULL,
    "closureId" TEXT NOT NULL,
    "actorKind" TEXT NOT NULL DEFAULT 'OWNER',
    "actorName" TEXT NOT NULL,
    "shareId" TEXT,
    "action" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClosureEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Cassette" (
    "id" TEXT NOT NULL,
    "closureId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "capacity" INTEGER NOT NULL DEFAULT 12,
    "label" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Cassette_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Cable" (
    "id" TEXT NOT NULL,
    "closureId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" TEXT,
    "fiberCount" INTEGER NOT NULL,
    "moduleCount" INTEGER NOT NULL DEFAULT 1,
    "moduleCapacity" INTEGER NOT NULL DEFAULT 12,
    "colorScheme" TEXT NOT NULL DEFAULT 'TIA598',
    "colorOrder" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "moduleColors" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "fromLocation" TEXT,
    "toLocation" TEXT,
    "fromClosureId" TEXT,
    "toClosureId" TEXT,
    "ownership" "CableOwnership" NOT NULL DEFAULT 'OURS',
    "sheathColor" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Cable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Fiber" (
    "id" TEXT NOT NULL,
    "cableId" TEXT NOT NULL,
    "moduleIndex" INTEGER NOT NULL DEFAULT 1,
    "position" INTEGER NOT NULL,
    "colorCode" INTEGER NOT NULL,
    "status" "FiberStatus" NOT NULL DEFAULT 'FREE',
    "label" TEXT,
    "notes" TEXT,

    CONSTRAINT "Fiber_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Splice" (
    "id" TEXT NOT NULL,
    "closureId" TEXT NOT NULL,
    "cassetteId" TEXT,
    "fiberAId" TEXT NOT NULL,
    "fiberBId" TEXT NOT NULL,
    "kind" "SpliceKind" NOT NULL DEFAULT 'FUSION',
    "lossDb" DOUBLE PRECISION,
    "splitterId" TEXT,
    "note" TEXT,
    "splicedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Splice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Splitter" (
    "id" TEXT NOT NULL,
    "closureId" TEXT NOT NULL,
    "cassetteId" TEXT,
    "label" TEXT NOT NULL,
    "ratio" TEXT NOT NULL DEFAULT '1:8',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Splitter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Photo" (
    "id" TEXT NOT NULL,
    "closureId" TEXT NOT NULL,
    "cassetteId" TEXT,
    "file" TEXT NOT NULL,
    "thumb" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "caption" TEXT,
    "pins" JSONB NOT NULL DEFAULT '[]',
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Photo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareLink" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "projectId" TEXT,
    "closureId" TEXT,
    "mode" "ShareMode" NOT NULL DEFAULT 'READ',
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "views" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Setting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Setting_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "CableTypePreset" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fiberCount" INTEGER NOT NULL DEFAULT 8,
    "moduleCount" INTEGER NOT NULL DEFAULT 1,
    "moduleCapacity" INTEGER NOT NULL DEFAULT 12,
    "colorScheme" TEXT NOT NULL DEFAULT 'TIA598',
    "colorOrder" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "moduleColors" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "ownership" TEXT NOT NULL DEFAULT 'OURS',
    "sheathColor" TEXT,
    "note" TEXT,
    "isBuiltIn" BOOLEAN NOT NULL DEFAULT false,
    "order" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CableTypePreset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Project_name_idx" ON "Project"("name");

-- CreateIndex
CREATE INDEX "Closure_projectId_idx" ON "Closure"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "Closure_projectId_number_key" ON "Closure"("projectId", "number");

-- CreateIndex
CREATE INDEX "ClosureEvent_closureId_createdAt_idx" ON "ClosureEvent"("closureId", "createdAt");

-- CreateIndex
CREATE INDEX "Cassette_closureId_idx" ON "Cassette"("closureId");

-- CreateIndex
CREATE UNIQUE INDEX "Cassette_closureId_number_key" ON "Cassette"("closureId", "number");

-- CreateIndex
CREATE INDEX "Cable_closureId_idx" ON "Cable"("closureId");

-- CreateIndex
CREATE INDEX "Cable_fromClosureId_idx" ON "Cable"("fromClosureId");

-- CreateIndex
CREATE INDEX "Cable_toClosureId_idx" ON "Cable"("toClosureId");

-- CreateIndex
CREATE UNIQUE INDEX "Cable_closureId_label_key" ON "Cable"("closureId", "label");

-- CreateIndex
CREATE INDEX "Fiber_cableId_idx" ON "Fiber"("cableId");

-- CreateIndex
CREATE UNIQUE INDEX "Fiber_cableId_moduleIndex_position_key" ON "Fiber"("cableId", "moduleIndex", "position");

-- CreateIndex
CREATE INDEX "Splice_closureId_idx" ON "Splice"("closureId");

-- CreateIndex
CREATE INDEX "Splice_cassetteId_idx" ON "Splice"("cassetteId");

-- CreateIndex
CREATE UNIQUE INDEX "Splice_fiberAId_fiberBId_key" ON "Splice"("fiberAId", "fiberBId");

-- CreateIndex
CREATE INDEX "Splitter_closureId_idx" ON "Splitter"("closureId");

-- CreateIndex
CREATE INDEX "Photo_closureId_idx" ON "Photo"("closureId");

-- CreateIndex
CREATE UNIQUE INDEX "ShareLink_token_key" ON "ShareLink"("token");

-- CreateIndex
CREATE UNIQUE INDEX "CableTypePreset_name_key" ON "CableTypePreset"("name");

-- AddForeignKey
ALTER TABLE "Closure" ADD CONSTRAINT "Closure_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClosureEvent" ADD CONSTRAINT "ClosureEvent_closureId_fkey" FOREIGN KEY ("closureId") REFERENCES "Closure"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cassette" ADD CONSTRAINT "Cassette_closureId_fkey" FOREIGN KEY ("closureId") REFERENCES "Closure"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cable" ADD CONSTRAINT "Cable_closureId_fkey" FOREIGN KEY ("closureId") REFERENCES "Closure"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cable" ADD CONSTRAINT "Cable_fromClosureId_fkey" FOREIGN KEY ("fromClosureId") REFERENCES "Closure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cable" ADD CONSTRAINT "Cable_toClosureId_fkey" FOREIGN KEY ("toClosureId") REFERENCES "Closure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Fiber" ADD CONSTRAINT "Fiber_cableId_fkey" FOREIGN KEY ("cableId") REFERENCES "Cable"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Splice" ADD CONSTRAINT "Splice_closureId_fkey" FOREIGN KEY ("closureId") REFERENCES "Closure"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Splice" ADD CONSTRAINT "Splice_cassetteId_fkey" FOREIGN KEY ("cassetteId") REFERENCES "Cassette"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Splice" ADD CONSTRAINT "Splice_fiberAId_fkey" FOREIGN KEY ("fiberAId") REFERENCES "Fiber"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Splice" ADD CONSTRAINT "Splice_fiberBId_fkey" FOREIGN KEY ("fiberBId") REFERENCES "Fiber"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Splice" ADD CONSTRAINT "Splice_splitterId_fkey" FOREIGN KEY ("splitterId") REFERENCES "Splitter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Splitter" ADD CONSTRAINT "Splitter_closureId_fkey" FOREIGN KEY ("closureId") REFERENCES "Closure"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Splitter" ADD CONSTRAINT "Splitter_cassetteId_fkey" FOREIGN KEY ("cassetteId") REFERENCES "Cassette"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_closureId_fkey" FOREIGN KEY ("closureId") REFERENCES "Closure"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_cassetteId_fkey" FOREIGN KEY ("cassetteId") REFERENCES "Cassette"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_closureId_fkey" FOREIGN KEY ("closureId") REFERENCES "Closure"("id") ON DELETE CASCADE ON UPDATE CASCADE;

