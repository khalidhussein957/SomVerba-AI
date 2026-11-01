ALTER TABLE sv_ai_feedback ALTER COLUMN rating DROP NOT NULL;
ALTER TABLE sv_ai_feedback ADD COLUMN outcome text CHECK (outcome IN ('accepted','rejected'));
ALTER TABLE sv_ai_feedback ADD CONSTRAINT sv_ai_feedback_value_check CHECK (rating IS NOT NULL OR outcome IS NOT NULL);
