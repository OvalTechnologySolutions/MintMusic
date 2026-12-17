ALTER TABLE "alpha_cohort_invites"
  ADD COLUMN "reusable" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "artist_pro_until" TIMESTAMP(3),
  ADD CONSTRAINT "template_has_no_member" CHECK (NOT "reusable" OR "redeemed_by_id" IS NULL);
