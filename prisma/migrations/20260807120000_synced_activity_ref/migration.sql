-- CreateTable
CREATE TABLE "SyncedActivityRef" (
    "stravaActivityId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "credits" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncedActivityRef_pkey" PRIMARY KEY ("stravaActivityId")
);

-- CreateIndex
CREATE INDEX "SyncedActivityRef_userId_idx" ON "SyncedActivityRef"("userId");

-- CreateIndex
CREATE INDEX "SyncedActivityRef_createdAt_idx" ON "SyncedActivityRef"("createdAt");

-- AddForeignKey
ALTER TABLE "SyncedActivityRef" ADD CONSTRAINT "SyncedActivityRef_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill from activities already counted, so the first retention purge cannot let a
-- re-sync double-count history. Activities tied to a challenge record that credit; those
-- with no challenge record an empty map (seen, but never added to anyone's progress).
INSERT INTO "SyncedActivityRef" ("stravaActivityId", "userId", "credits", "createdAt")
SELECT
    "stravaActivityId",
    "userId",
    CASE
        WHEN "challengeId" IS NULL THEN '{}'::jsonb
        ELSE jsonb_build_object("challengeId", "distance")
    END,
    "createdAt"
FROM "Activity"
ON CONFLICT ("stravaActivityId") DO NOTHING;
