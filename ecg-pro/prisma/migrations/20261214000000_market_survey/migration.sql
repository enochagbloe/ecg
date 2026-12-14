CREATE TABLE "MarketSurveyResponse" (
 "id" TEXT PRIMARY KEY, "email" TEXT NOT NULL,
 "customerCategory" TEXT NOT NULL, "customerSegment" TEXT NOT NULL,
 "challenge" TEXT NOT NULL, "usefulnessRating" INTEGER NOT NULL CHECK ("usefulnessRating" BETWEEN 1 AND 5),
 "preferredFeature" TEXT NOT NULL, "adoptionInterest" TEXT NOT NULL,
 "pricingPreference" TEXT NOT NULL, "privacyAcknowledged" BOOLEAN NOT NULL CHECK ("privacyAcknowledged"),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "MarketSurveyResponse_customerSegment_idx" ON "MarketSurveyResponse"("customerSegment");
CREATE INDEX "MarketSurveyResponse_createdAt_idx" ON "MarketSurveyResponse"("createdAt");
