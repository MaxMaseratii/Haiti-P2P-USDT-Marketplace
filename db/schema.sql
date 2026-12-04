CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE user_role AS ENUM ('USER', 'AGENT', 'ADMIN');
CREATE TYPE kyc_status AS ENUM ('NONE', 'PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE pay_method_type AS ENUM ('MONCASH', 'NATCASH', 'BANK');
CREATE TYPE ad_side AS ENUM ('SELL', 'BUY');
CREATE TYPE ad_status AS ENUM ('ACTIVE', 'PAUSED', 'SOLD_OUT', 'CLOSED');
CREATE TYPE order_state AS ENUM (
  'ORDER_CREATED', 'AWAITING_PAYMENT', 'PAID_CLAIMED', 'DISPUTED',
  'RELEASING', 'COMPLETED', 'REFUNDING', 'REFUNDED', 'CANCELLED_TIMEOUT');
CREATE TYPE refund_reason AS ENUM ('BUYER_CANCEL', 'PAY_TIMEOUT', 'DISPUTE_SELLER_WINS');
CREATE TYPE dispute_status AS ENUM ('OPEN', 'RESOLVED_BUYER', 'RESOLVED_SELLER');
CREATE TYPE escrow_tx_kind AS ENUM ('LOCK', 'RELEASE', 'REFUND');
CREATE TYPE escrow_tx_status AS ENUM ('SENT', 'CONFIRMED', 'FAILED');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone         text UNIQUE NOT NULL,
  full_name     text NOT NULL,
  role          user_role NOT NULL DEFAULT 'USER',
  tier          smallint NOT NULL DEFAULT 0 CHECK (tier BETWEEN 0 AND 3),
  banned        boolean NOT NULL DEFAULT false,
  strikes       smallint NOT NULL DEFAULT 0,
  wallet_addr   text,
  suspended_until timestamptz,
  display_name  text,                   -- optional public name, e.g. a company
  bio           text,
  avatar        bytea,
  avatar_mime   text,
  cover         bytea,                  -- business cover (background) photo
  pw_hash       text,                   -- scrypt hash; NULL = log in with email codes only
  pw_fails      int NOT NULL DEFAULT 0,
  pw_locked_until timestamptz,
  tokens_after  timestamptz,          -- logins made before this time stop working (password changed)
  business_status text,                 -- Commercial Seller: NULL (personal), PENDING, APPROVED, REJECTED
  business_name text, business_type text, business_reg text, business_note text,
  business_at   timestamptz, business_reviewed_at timestamptz,
  book          text NOT NULL DEFAULT 'PUBLIC',  -- DIASPORA sells today's floor–136. PUBLIC sells 137–145.
  business_paid_until timestamptz,              -- Commercial Seller fee, 5 USDT, 30 days
  cover_mime    text,
  kyc_challenge text,
  closed_at     timestamptz,            -- the person closed their account                   -- code the person must say in their ID video
  binance_uid   text,                   -- where to receive crypto by Binance internal transfer
  payout_network text,
  payout_addr   text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE kyc (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id),
  status        kyc_status NOT NULL DEFAULT 'PENDING',
  id_doc_ref    text NOT NULL,          -- pointer to the stored ID image, not the image
  name_on_id    text NOT NULL,
  id_type       text,                   -- NATIONAL_ID, PASSPORT or DRIVER_LICENSE
  id_number     text,
  challenge     text,                   -- the words the person had to say in their video
  reviewed_by   uuid REFERENCES users(id),
  reviewed_at   timestamptz,
  auto_status   text,                   -- automatic check: QUEUED, RUNNING, AUTO_APPROVED, NEEDS_YOU
  auto_result   jsonb,
  auto_at       timestamptz,
  face_vec      real[],                 -- face print from the video, to catch one face on two accounts
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Linked accounts: a user may receive gourdes into another REGISTERED, ID-checked person's MonCash/NatCash/bank
-- account, only after that person accepts. Each link costs LINK_FEE_USDT every 30 days.
CREATE TABLE account_links (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          uuid NOT NULL REFERENCES users(id),   -- the trader who uses the account
  member_id         uuid NOT NULL REFERENCES users(id),   -- the person who owns the account
  payment_method_id uuid,                                 -- the member's account, set when they accept
  status            text NOT NULL DEFAULT 'PENDING' CONSTRAINT account_links_status_check CHECK (status IN ('PENDING','UNPAID','ACTIVE','ENDED')),
  paid_until        timestamptz,                          -- old monthly fee (not used any more)
  paid_at           timestamptz,                          -- one-time fee paid
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (owner_id <> member_id)
);
CREATE UNIQUE INDEX account_links_open ON account_links (owner_id, member_id) WHERE status <> 'ENDED';

-- ID photos and the video. Drafts (kyc_id NULL) until the person presses Send.
CREATE TABLE kyc_files (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id),
  kyc_id     uuid REFERENCES kyc(id),
  kind       text NOT NULL CONSTRAINT kyc_files_kind_check CHECK (kind IN ('FRONT', 'BACK', 'VIDEO', 'FACE1', 'FACE2', 'FACE3', 'SELFIE')),
  mime       text NOT NULL,
  size       int NOT NULL,
  data       bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX kyc_files_draft ON kyc_files (user_id, kind) WHERE kyc_id IS NULL;
CREATE INDEX kyc_files_kyc ON kyc_files (kyc_id);

CREATE TABLE payment_methods (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id),
  type          pay_method_type NOT NULL,
  account_name  text NOT NULL,          -- must match name_on_id
  account_ref   text NOT NULL,          -- MonCash/NatCash number or bank account
  verified      boolean NOT NULL DEFAULT false,
  bank_name     text,                   -- for BANK accounts: which bank
  -- Family receiver: an account of someone else (family in Haiti) the user sends money to.
  is_receiver   boolean NOT NULL DEFAULT false,
  receiver_phone text,                  -- their phone, they get an SMS to confirm the money arrived
  paid_until    timestamptz,            -- extra receivers are paid monthly; the first one is free (NULL)
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- One MonCash/NatCash/bank account belongs to one user. Family receivers are the exception.
CREATE UNIQUE INDEX payment_methods_account_uniq ON payment_methods (type, account_ref) WHERE NOT is_receiver;

CREATE TABLE ads (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id),
  side            ad_side NOT NULL,
  asset           text NOT NULL DEFAULT 'USDT' CHECK (asset IN ('USDT', 'USDC')),
  price_htg       numeric(14,2) NOT NULL CHECK (price_htg > 0),   -- HTG per 1 unit
  total_amount    numeric(18,6) NOT NULL CHECK (total_amount > 0),
  remaining       numeric(18,6) NOT NULL CHECK (remaining >= 0),
  min_order_htg   numeric(14,2) NOT NULL CHECK (min_order_htg > 0),
  max_order_htg   numeric(14,2) NOT NULL,
  pay_type        pay_method_type NOT NULL,
  payment_method_id uuid REFERENCES payment_methods(id),   -- SELL ads: where the seller is paid. BUY ads: null.
  pay_types       text[],                -- all payment types this ad accepts (MONCASH, NATCASH, BANK)
  pay_methods     uuid[],                -- SELL ads: all the seller's accounts the buyer may pay into
  fee_rate        numeric(7,5) NOT NULL DEFAULT 0,
  flat_fee        numeric(18,6) NOT NULL DEFAULT 0, -- diaspora sends: 1 USDT once, inside the lock
  personal        boolean NOT NULL DEFAULT false,   -- a buy ad from a person without an Entrepreneur account (140-145, Entrepreneurs fill it)
  reserved        numeric(18,6) NOT NULL DEFAULT 0 CHECK (reserved >= 0), -- SELL ads: USDT held for this ad
  status          ad_status NOT NULL DEFAULT 'ACTIVE',
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (max_order_htg >= min_order_htg),
  CHECK (remaining <= total_amount),
  CHECK ((side = 'SELL') = (payment_method_id IS NOT NULL))
);
CREATE INDEX ads_book_idx ON ads (side, asset, price_htg) WHERE status = 'ACTIVE';

CREATE TABLE orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_id           uuid NOT NULL REFERENCES ads(id),
  buyer_id        uuid NOT NULL REFERENCES users(id),
  seller_id       uuid NOT NULL REFERENCES users(id),
  asset           text NOT NULL,
  amount          numeric(18,6) NOT NULL CHECK (amount > 0),
  price_htg       numeric(14,2) NOT NULL,           -- price frozen at order time
  total_htg       numeric(14,2) NOT NULL,
  fee_amount      numeric(18,6) NOT NULL DEFAULT 0, -- taken from the seller, in USDT
  payment_method_id uuid NOT NULL REFERENCES payment_methods(id),
  receiver_token_hash text,              -- SMS link for a family receiver to confirm the money arrived
  receiver_said   text,                  -- RECEIVED or NOT_RECEIVED
  receiver_at     timestamptz,
  pay_reference   text NOT NULL,                    -- code the buyer must put in the payment note
  state           order_state NOT NULL DEFAULT 'ORDER_CREATED',
  refund_reason   refund_reason,
  state_deadline  timestamptz,                      -- next timer for this state
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (buyer_id <> seller_id),
  CHECK ((state IN ('REFUNDING', 'REFUNDED')) = (refund_reason IS NOT NULL))
);
CREATE INDEX orders_deadline_idx ON orders (state_deadline)
  WHERE state IN ('ORDER_CREATED', 'AWAITING_PAYMENT', 'PAID_CLAIMED');

-- Only these moves are legal. A trigger enforces them.
CREATE TABLE order_transitions (
  from_state order_state NOT NULL,
  to_state   order_state NOT NULL,
  PRIMARY KEY (from_state, to_state)
);
INSERT INTO order_transitions VALUES
  ('ORDER_CREATED',    'AWAITING_PAYMENT'),
  ('ORDER_CREATED',    'CANCELLED_TIMEOUT'),
  ('AWAITING_PAYMENT', 'PAID_CLAIMED'),
  ('AWAITING_PAYMENT', 'REFUNDING'),
  ('PAID_CLAIMED',     'RELEASING'),
  ('PAID_CLAIMED',     'DISPUTED'),
  ('DISPUTED',         'RELEASING'),
  ('DISPUTED',         'REFUNDING'),
  ('RELEASING',        'COMPLETED'),
  ('REFUNDING',        'REFUNDED');

-- Append-only log of everything that happens to an order.
CREATE TABLE order_events (
  id          bigserial PRIMARY KEY,
  order_id    uuid NOT NULL REFERENCES orders(id),
  actor_id    uuid REFERENCES users(id),            -- null = system
  from_state  order_state,
  to_state    order_state,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_events_order_idx ON order_events (order_id, id);

CREATE FUNCTION order_events_block_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'order_events is append-only';
END $$ LANGUAGE plpgsql;
CREATE TRIGGER order_events_no_update BEFORE UPDATE OR DELETE ON order_events
  FOR EACH ROW EXECUTE FUNCTION order_events_block_change();

CREATE FUNCTION orders_check_transition() RETURNS trigger AS $$
BEGIN
  IF NEW.state <> OLD.state THEN
    IF NOT EXISTS (SELECT 1 FROM order_transitions
                   WHERE from_state = OLD.state AND to_state = NEW.state) THEN
      RAISE EXCEPTION 'illegal order move % -> %', OLD.state, NEW.state;
    END IF;
    INSERT INTO order_events (order_id, actor_id, from_state, to_state, note)
      VALUES (NEW.id,
              NULLIF(current_setting('app.actor', true), '')::uuid,
              OLD.state, NEW.state,
              NULLIF(current_setting('app.note', true), ''));
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$ LANGUAGE plpgsql;
CREATE TRIGGER orders_transition BEFORE UPDATE ON orders
  FOR EACH ROW EXECUTE FUNCTION orders_check_transition();

CREATE TABLE chat_messages (
  id          bigserial PRIMARY KEY,
  order_id    uuid NOT NULL REFERENCES orders(id),
  sender_id   uuid REFERENCES users(id),            -- null = system message
  body        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_order_idx ON chat_messages (order_id, id);

CREATE TABLE disputes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     uuid NOT NULL UNIQUE REFERENCES orders(id),
  opened_by    uuid REFERENCES users(id),           -- null = system (seller silent)
  reason       text NOT NULL,
  status       dispute_status NOT NULL DEFAULT 'OPEN',
  agent_id     uuid REFERENCES users(id),
  decision_note text,
  evidence_due timestamptz NOT NULL,
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE evidence (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id  uuid NOT NULL REFERENCES disputes(id),
  uploaded_by uuid NOT NULL REFERENCES users(id),
  kind        text NOT NULL CHECK (kind IN ('RECEIPT', 'STATEMENT', 'CHAT_EXPORT', 'OTHER')),
  file_ref    text NOT NULL,                 -- a link, or 'upload:<id>' for a stored file
  mime        text,
  orig_name   text,
  data        bytea,                         -- the stored file itself (kept in the database so it survives redeploys)
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE escrow_txs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id    uuid NOT NULL REFERENCES orders(id),
  kind        escrow_tx_kind NOT NULL,
  tx_hash     text,
  status      escrow_tx_status NOT NULL DEFAULT 'SENT',
  attempts    smallint NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz
);
-- One successful lock, and only one successful final move, per order.
CREATE UNIQUE INDEX escrow_one_lock ON escrow_txs (order_id) WHERE kind = 'LOCK' AND status <> 'FAILED';
CREATE UNIQUE INDEX escrow_one_exit ON escrow_txs (order_id) WHERE kind IN ('RELEASE', 'REFUND') AND status <> 'FAILED';

CREATE TABLE ratings (
  order_id    uuid NOT NULL REFERENCES orders(id),
  rater_id    uuid NOT NULL REFERENCES users(id),
  rated_id    uuid NOT NULL REFERENCES users(id),
  stars       smallint NOT NULL CHECK (stars BETWEEN 1 AND 5),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, rater_id)
);

CREATE TABLE tier_limits (
  tier              smallint PRIMARY KEY CHECK (tier BETWEEN 0 AND 3),
  max_order_htg     numeric(14,2) NOT NULL,
  max_daily_htg     numeric(14,2) NOT NULL,
  max_open_orders   smallint NOT NULL
);

CREATE TABLE screening_hits (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  list_name   text NOT NULL,
  matched_name text NOT NULL,
  resolved    boolean NOT NULL DEFAULT false,
  resolved_by uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE blocklist (
  id          bigserial PRIMARY KEY,
  kind        text NOT NULL CHECK (kind IN ('PHONE', 'WALLET', 'PAY_ACCOUNT', 'NAME')),
  value       text NOT NULL,
  reason      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, value)
);

-- Dispute votes: big orders need two agents to agree. An admin vote is final.
CREATE TABLE dispute_votes (
  dispute_id  uuid NOT NULL REFERENCES disputes(id),
  agent_id    uuid NOT NULL REFERENCES users(id),
  decision    text NOT NULL CHECK (decision IN ('BUYER', 'SELLER')),
  note        text,
  fake_proof  boolean NOT NULL DEFAULT false,
  penalize    boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (dispute_id, agent_id)
);

-- Internal USDT/USDC ledger used by the simulated escrow (MOCK_ESCROW=true).
-- With a real on-chain escrow, balances live in the contract instead.
CREATE TABLE wallet_balances (
  user_id    uuid NOT NULL REFERENCES users(id),
  asset      text NOT NULL CHECK (asset IN ('USDT', 'USDC')),
  available  numeric(18,6) NOT NULL DEFAULT 0 CHECK (available >= 0),
  locked     numeric(18,6) NOT NULL DEFAULT 0 CHECK (locked >= 0),
  PRIMARY KEY (user_id, asset)
);

INSERT INTO tier_limits (tier, max_order_htg, max_daily_htg, max_open_orders) VALUES
  (0, 0, 0, 0),
  (1, 150000, 300000, 1),
  (2, 150000, 300000, 3),
  (3, 250000, 750000, 5);

-- The platform's own fee account (receives fees in USDT/USDC only).
INSERT INTO users (id, phone, full_name, role)
  VALUES ('00000000-0000-0000-0000-000000000001', 'platform', 'Platform fees', 'ADMIN');

-- One-time SMS codes. Only a hash of the code is stored.
CREATE TABLE otp_codes (
  id          bigserial PRIMARY KEY,
  phone       text NOT NULL,
  code_hash   text NOT NULL,
  expires_at  timestamptz NOT NULL,
  attempts    smallint NOT NULL DEFAULT 0,
  used        boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX otp_phone_idx ON otp_codes (phone, created_at DESC);

-- ---- On-chain escrow (ESCROW_MODE=EVM) ----
-- One wallet belongs to one account.
CREATE UNIQUE INDEX users_wallet_unique ON users (lower(wallet_addr)) WHERE wallet_addr IS NOT NULL;
-- The seller's signed approval to release, kept until the release is sent.
ALTER TABLE orders ADD COLUMN release_sig text, ADD COLUMN release_deadline bigint;
-- Deposits and withdrawals seen on the chain. One row per log, applied to wallet_balances once.
CREATE TABLE chain_events (
  id           bigserial PRIMARY KEY,
  tx_hash      text NOT NULL,
  log_index    int  NOT NULL,
  block_number bigint NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('DEPOSIT','WITHDRAW')),
  token        text NOT NULL,
  address      text NOT NULL,
  amount       numeric(18,6) NOT NULL,
  applied      boolean NOT NULL DEFAULT false,
  error        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tx_hash, log_index)
);
CREATE TABLE chain_state (key text PRIMARY KEY, value text NOT NULL);
-- The buyer's flat lock fee (comes out of the USDT the buyer gets; goes to the platform).
ALTER TABLE orders ADD COLUMN lock_fee numeric(18,6) NOT NULL DEFAULT 0;
-- Login codes by email (SMS_PROVIDER=email).
ALTER TABLE users ADD COLUMN email text;
ALTER TABLE otp_codes ADD COLUMN email text;
CREATE UNIQUE INDEX users_email_unique ON users (lower(email)) WHERE email IS NOT NULL;
-- Terms, business profiles, payment-delay protection.
ALTER TABLE users ADD COLUMN terms_version text;
ALTER TABLE users ADD COLUMN terms_at timestamptz;
ALTER TABLE users ADD COLUMN department text;
ALTER TABLE users ADD COLUMN area text;
ALTER TABLE users ADD COLUMN response_min smallint;
ALTER TABLE ratings ADD COLUMN comment text;
ALTER TABLE orders ADD COLUMN paid_at timestamptz;
ALTER TABLE orders ADD COLUMN seller_eta_min smallint;
ALTER TABLE orders ADD COLUMN seller_eta_at timestamptz;
ALTER TABLE orders ADD COLUMN delay_until timestamptz;
ALTER TABLE orders ADD COLUMN delay_count smallint NOT NULL DEFAULT 0;
CREATE TABLE user_photos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id), mime text NOT NULL, size int NOT NULL, data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX user_photos_user ON user_photos (user_id, created_at);
CREATE TABLE provider_status (provider text PRIMARY KEY, down boolean NOT NULL DEFAULT false, note text, updated_by uuid REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE order_reports (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id), reporter_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL, note text, status text NOT NULL DEFAULT 'OPEN', created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE app_settings (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE support_tickets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES users(id), contact text, lang text, message text NOT NULL,
  page text, reply text, replied_by uuid REFERENCES users(id), replied_at timestamptz, status text NOT NULL DEFAULT 'OPEN', created_at timestamptz NOT NULL DEFAULT now());

-- Lock-on-match sell ads: the seller posts first and locks the USDT only when a buyer orders.
-- A seller who does not lock in time gets a no-lock mark on that order (shown on their profile).
ALTER TABLE ads ADD COLUMN lock_mode text NOT NULL DEFAULT 'NOW' CHECK (lock_mode IN ('NOW', 'MATCH'));
ALTER TABLE orders ADD COLUMN no_lock_fault boolean NOT NULL DEFAULT false;

-- New-ad alerts (email + the bell in the app) and personal notifications.
ALTER TABLE users ADD COLUMN ad_alerts boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN alerts_sent_at timestamptz;
ALTER TABLE users ADD COLUMN alert_key text;
ALTER TABLE users ADD COLUMN notes_seen_at timestamptz;
CREATE TABLE notifications (id bigserial PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL,
  body text NOT NULL, link text, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX notifications_user ON notifications (user_id, created_at DESC);
ALTER TABLE ads ADD COLUMN link_views integer NOT NULL DEFAULT 0;
-- Where the buyer wants the USDT sent after release (the buyer sends it with one signature).
ALTER TABLE orders ADD COLUMN payout_where text;
-- Several wallets per account, each with a name. users.wallet_addr is the one in use now.
-- The contract keeps USDT per address, so old wallets stay linked: their USDT and their orders stay reachable.
CREATE TABLE user_wallets (
  addr       text NOT NULL,
  user_id    uuid NOT NULL REFERENCES users(id),
  name       text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX user_wallets_addr ON user_wallets (lower(addr));
CREATE INDEX user_wallets_user ON user_wallets (user_id);
-- Which wallet holds a SELL ad's reserve, and which wallets an order locked with (as on the chain).
ALTER TABLE ads ADD COLUMN wallet_addr text;
ALTER TABLE orders ADD COLUMN seller_addr text;
ALTER TABLE orders ADD COLUMN buyer_addr text;
-- Seller choice: may the ad be split between several people? false = one person takes all that is left.
ALTER TABLE ads ADD COLUMN allow_split boolean NOT NULL DEFAULT true;

-- Affiliate: each person has a referral code. A new person who signs up with it is "referred".
-- When the referred person finishes their FIRST order, the referrer earns a small reward (a ledger row; the owner pays it out).
ALTER TABLE users ADD COLUMN ref_code text UNIQUE;
ALTER TABLE users ADD COLUMN referred_by uuid REFERENCES users(id);
CREATE TABLE referral_rewards (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id uuid NOT NULL REFERENCES users(id),
  referred_id uuid NOT NULL UNIQUE REFERENCES users(id),   -- one reward per referred person, ever
  order_id    uuid NOT NULL REFERENCES orders(id),
  amount      numeric(18,6) NOT NULL,
  asset       text NOT NULL DEFAULT 'USDT',
  status      text NOT NULL DEFAULT 'EARNED' CHECK (status IN ('EARNED','REQUESTED','PAID','CREDITED')),   -- REQUESTED = the inviter pressed Withdraw
  requested_at timestamptz,
  paid_at     timestamptz,
  paid_by     uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX referral_rewards_referrer ON referral_rewards (referrer_id, created_at DESC);

-- Online / Offline: a seller can be away for a time. Ads stay visible; people cannot order, but they can RESERVE.
-- When the seller is back, the people who reserved get a notification and can start their order.
ALTER TABLE users ADD COLUMN away_from  timestamptz;
ALTER TABLE users ADD COLUMN away_until timestamptz;
CREATE TABLE reservations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ad_id       uuid NOT NULL REFERENCES ads(id),
  user_id     uuid NOT NULL REFERENCES users(id),     -- the person who reserves
  amount      numeric(18,6) NOT NULL CHECK (amount > 0),
  want_at     timestamptz,                             -- when the person wants to do it (optional)
  state       text NOT NULL DEFAULT 'WAITING' CHECK (state IN ('WAITING','NOTIFIED','USED','CANCELLED','EXPIRED')),
  notified_at timestamptz,
  expires_at  timestamptz NOT NULL,
  order_id    uuid REFERENCES orders(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX reservations_one_active ON reservations (ad_id, user_id) WHERE state IN ('WAITING','NOTIFIED');
CREATE INDEX reservations_ad ON reservations (ad_id, state);

-- Buyer details (country, city, date of birth) and the affiliate fee credit.
-- Affiliate money is no longer withdrawn: it is a credit on the person's account that pays their 0.5% fee on the orders they sell.
ALTER TABLE users ADD COLUMN addr_country text;
ALTER TABLE users ADD COLUMN addr_city text;
ALTER TABLE users ADD COLUMN birth_date date;
ALTER TABLE users ADD COLUMN fee_credit numeric(18,6) NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN fee_credit_used numeric(18,6) NOT NULL DEFAULT 0;

-- Resevwa Goud and Entrepreneurs (Dec 2026).
ALTER TABLE ads ADD COLUMN public_at timestamptz NOT NULL DEFAULT now();  -- before this time only Entrepreneurs see the ad
ALTER TABLE ads ADD COLUMN sender boolean NOT NULL DEFAULT false;        -- a Resevwa Goud offer (price set by the app)
ALTER TABLE users ADD COLUMN entrepreneur_at timestamptz;                -- when the person opened the Entrepreneur account (first month free)
ALTER TABLE users ADD COLUMN last_seen_at timestamptz;
ALTER TABLE users ADD COLUMN sent_before boolean;                        -- signup questions
ALTER TABLE users ADD COLUMN sent_with text;
ALTER TABLE users ADD COLUMN sent_fee_100 numeric(10,2);
ALTER TABLE users ADD COLUMN survey_at timestamptz;
ALTER TABLE users ADD COLUMN gas_sent_at timestamptz;
ALTER TABLE users ADD COLUMN ref_clicks integer NOT NULL DEFAULT 0;     -- how many times the invite link was opened
ALTER TABLE orders ADD COLUMN fee_credit_used numeric(18,6) NOT NULL DEFAULT 0; -- affiliate credit that paid part of the seller fee (given back if refunded)
ALTER TABLE orders ADD COLUMN biz_fee numeric(18,6) NOT NULL DEFAULT 0;          -- Entrepreneur month taken from this purchase (inside the lock fee)
-- One-tap move into the wallet app's browser: a code that works once, for 3 minutes, and logs that browser in.
CREATE TABLE login_handoffs (code text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), expires_at timestamptz NOT NULL, used_at timestamptz);

-- MonCash / NatCash agents: they have an agent number, and their Entrepreneur month is AGENT_MONTH_USDT.
ALTER TABLE users ADD COLUMN is_agent boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN agent_net text;
ALTER TABLE users ADD COLUMN agent_code text;

-- Page events for the owner insights.
CREATE TABLE track_events (id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), user_id uuid, anon text, kind text NOT NULL, page text, ms integer, data jsonb);
CREATE INDEX track_events_at ON track_events (at);
CREATE INDEX track_events_kind ON track_events (kind, at);

-- Official sanctions lists (UN, OFAC, UK, Canada), refreshed every day.
CREATE TABLE sanctions_names (source text NOT NULL, norm text NOT NULL, PRIMARY KEY (source, norm));
CREATE INDEX sanctions_words ON sanctions_names USING gin (string_to_array(norm, ' '));
CREATE TABLE sanctions_sources (source text PRIMARY KEY, label text, names int NOT NULL DEFAULT 0, ok_at timestamptz, error text, error_at timestamptz);
-- Safety: the kinds of device each account logs in from (a new one sends an alert).
CREATE TABLE login_devices (user_id uuid NOT NULL REFERENCES users(id), device text NOT NULL, first_at timestamptz NOT NULL DEFAULT now(), last_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, device));

-- Buyers who do not pay. The buyer pays the network fee twice on a finished order: the extra part goes into the
-- cover fund. When a buyer does not pay, the seller gets one network fee back from the fund (as fee credit),
-- and too many unpaid orders pause the buyer.
ALTER TABLE orders ADD COLUMN cover_fee numeric(18,6) NOT NULL DEFAULT 0;   -- the extra part the buyer pays into the cover fund
ALTER TABLE orders ADD COLUMN cover_paid numeric(18,6) NOT NULL DEFAULT 0;  -- what the seller got from the fund when the buyer did not pay
ALTER TABLE orders ADD COLUMN no_pay_fault boolean NOT NULL DEFAULT false;  -- the buyer did not pay (timeout or cancel after the lock)
ALTER TABLE orders ADD COLUMN pay_reminded boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN buyer_blocked_until timestamptz;
CREATE TABLE cover_fund (id bigserial PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id), kind text NOT NULL CHECK (kind IN ('IN','OUT')),
  user_id uuid REFERENCES users(id), amount numeric(18,6) NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (order_id, kind));

-- Option C: the seller signs the lock, the buyer signs "I paid", the order releases by itself at auto_release_at unless disputed.
ALTER TABLE orders ADD COLUMN lock_sig text;
ALTER TABLE orders ADD COLUMN lock_deadline bigint;
ALTER TABLE orders ADD COLUMN claim_sig text;
ALTER TABLE orders ADD COLUMN claim_deadline bigint;
ALTER TABLE orders ADD COLUMN claimed_chain boolean NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN auto_release_at timestamptz;
ALTER TABLE orders ADD COLUMN release_by text;
ALTER TABLE orders ADD COLUMN lock_pay_by bigint;  -- Option C: last moment (chain time) the buyer may say "I paid"

-- Help messages can carry one picture of the screen.
ALTER TABLE support_tickets ADD COLUMN image bytea;
ALTER TABLE support_tickets ADD COLUMN image_mime text;
ALTER TABLE support_tickets ADD COLUMN image_key text;

-- Every agent is approved by hand. National Agents send a document proving they are a MonCash / NatCash agent.
ALTER TABLE users ADD COLUMN agent_status text;
ALTER TABLE users ADD COLUMN agent_doc bytea;
ALTER TABLE users ADD COLUMN agent_doc_mime text;
ALTER TABLE users ADD COLUMN agent_note text;
ALTER TABLE users ADD COLUMN agent_applied_at timestamptz;
ALTER TABLE users ADD COLUMN agent_decided_at timestamptz;
ALTER TABLE users ADD COLUMN agent_decided_by uuid;

-- Everything staff change: who, what, where from, and whether it worked.
CREATE TABLE IF NOT EXISTS staff_actions (
  id         bigserial PRIMARY KEY,
  staff_id   uuid NOT NULL REFERENCES users(id),
  role       text NOT NULL,
  method     text NOT NULL,
  path       text NOT NULL,
  status     int  NOT NULL,
  ip         text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS staff_actions_time ON staff_actions (created_at DESC);
