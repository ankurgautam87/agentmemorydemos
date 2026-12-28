CREATE TABLE IF NOT EXISTS orders (
    owner text NOT NULL,
    number int NOT NULL,
    item text NOT NULL,
    quantity int NOT NULL CHECK(quantity > 0),
    delivery text NOT NULL,
    status text NOT NULL,
    late_minutes int NOT NULL DEFAULT 0,
    PRIMARY KEY (owner, number)
);
CREATE TABLE IF NOT EXISTS profile (
    owner text NOT NULL,
    field text NOT NULL,
    value text NOT NULL,
    source uuid NOT NULL,
    changed timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (owner, field)
);
CREATE TABLE IF NOT EXISTS episodes (
    seq bigserial PRIMARY KEY,
    owner text NOT NULL,
    session uuid NOT NULL,
    request uuid NOT NULL,
    agent int NOT NULL,
    question text NOT NULL,
    answer text NOT NULL,
    actions jsonb NOT NULL,
    trace jsonb NOT NULL,
    state jsonb NOT NULL,
    model text NOT NULL,
    calls int NOT NULL,
    created timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(owner, request)
);
CREATE INDEX IF NOT EXISTS customer_history ON episodes(owner,seq DESC);
CREATE INDEX IF NOT EXISTS session_log ON episodes(owner,session,seq DESC);

CREATE TABLE IF NOT EXISTS customers (
    owner text PRIMARY KEY,
    customer_id text NOT NULL,
    registered_name text NOT NULL,
    email text NOT NULL,
    phone text NOT NULL,
    home_address text NOT NULL,
    work_address text NOT NULL,
    membership_tier text NOT NULL,
    account_status text NOT NULL
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_to text;
-- NULL identifies turns saved before SDK tool tracking was added.
ALTER TABLE episodes ADD COLUMN IF NOT EXISTS tools jsonb;
-- Only inferred rows carry evidence. Explicit fields are never modified by the learner.
ALTER TABLE profile ADD COLUMN IF NOT EXISTS evidence jsonb;
CREATE TABLE IF NOT EXISTS learning_reviews (
    owner text NOT NULL,
    through_seq bigint NOT NULL,
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    report jsonb NOT NULL,
    PRIMARY KEY(owner,through_seq)
);
CREATE TABLE IF NOT EXISTS learning_clock (
    singleton boolean PRIMARY KEY CHECK (singleton),
    seconds int NOT NULL,
    last_scan timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS learning_activity (
    owner text PRIMARY KEY,
    through_seq bigint NOT NULL,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Manual rechecks of an unchanged history must still have their own audit entries.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema=current_schema() AND table_name='learning_reviews'
                     AND column_name='review_id') THEN
        ALTER TABLE learning_reviews ADD COLUMN review_id bigint GENERATED ALWAYS AS IDENTITY;
        ALTER TABLE learning_reviews DROP CONSTRAINT learning_reviews_pkey;
        ALTER TABLE learning_reviews ADD PRIMARY KEY (review_id);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS learning_review_history ON learning_reviews(owner,review_id DESC);
ALTER TABLE learning_activity ADD COLUMN IF NOT EXISTS manual boolean NOT NULL DEFAULT false;
ALTER TABLE learning_activity ADD COLUMN IF NOT EXISTS queued boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS learning_settings (
    browser text PRIMARY KEY,
    seconds int CHECK(seconds BETWEEN 0 AND 86400),
    minimum int NOT NULL DEFAULT 3 CHECK(minimum BETWEEN 1 AND 50),
    confidence double precision NOT NULL DEFAULT 0.8 CHECK(confidence BETWEEN 0 AND 1),
    last_scan timestamptz,
    next_scan timestamptz DEFAULT now()
);
INSERT INTO learning_settings(browser)
SELECT DISTINCT split_part(owner,':',1) FROM episodes ON CONFLICT DO NOTHING;
