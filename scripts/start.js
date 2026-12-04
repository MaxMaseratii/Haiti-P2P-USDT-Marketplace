// One command for a hosted server: make the tables if they are missing, then start.
import fs from 'node:fs';
import pg from 'pg';
import { config } from '../src/config.js';

if (!config.databaseUrl) { console.error('Set DATABASE_URL first.'); process.exit(1); }
const client = new pg.Client({ connectionString: config.databaseUrl, ...(config.pgSsl ? { ssl: { rejectUnauthorized: false } } : {}) });
await client.connect();
if (!(await client.query("SELECT to_regclass('public.orders') AS t")).rows[0].t) {
  await client.query(fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  console.log('Schema created.');
}
// Small upgrades for databases made by an older version.
for (const sql of [
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS bio text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar bytea', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_mime text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS binance_uid text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS payout_network text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS payout_addr text',
  'ALTER TABLE payment_methods ADD COLUMN IF NOT EXISTS bank_name text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS tokens_after timestamptz', 'ALTER TABLE evidence ADD COLUMN IF NOT EXISTS data bytea',
  'ALTER TABLE ads ADD COLUMN IF NOT EXISTS pay_types text[]', 'ALTER TABLE ads ADD COLUMN IF NOT EXISTS pay_methods uuid[]',
  'ALTER TABLE kyc ADD COLUMN IF NOT EXISTS id_type text', 'ALTER TABLE kyc ADD COLUMN IF NOT EXISTS id_number text', 'ALTER TABLE kyc ADD COLUMN IF NOT EXISTS challenge text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS kyc_challenge text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS closed_at timestamptz',
  `CREATE TABLE IF NOT EXISTS kyc_files (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id), kyc_id uuid REFERENCES kyc(id),
     kind text NOT NULL CHECK (kind IN ('FRONT','BACK','VIDEO')), mime text NOT NULL, size int NOT NULL, data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now())`,
  'CREATE UNIQUE INDEX IF NOT EXISTS kyc_files_draft ON kyc_files (user_id, kind) WHERE kyc_id IS NULL',
  'CREATE INDEX IF NOT EXISTS kyc_files_kyc ON kyc_files (kyc_id)',
  // automatic ID check: 3 face pictures taken during the video, and the robot's answer on each ID
  'ALTER TABLE kyc_files DROP CONSTRAINT IF EXISTS kyc_files_kind_check',
  "ALTER TABLE kyc_files ADD CONSTRAINT kyc_files_kind_check CHECK (kind IN ('FRONT','BACK','VIDEO','FACE1','FACE2','FACE3','SELFIE'))",
  // extra receiving accounts: one-time fee; UNPAID = accepted, waiting for the fee
  'ALTER TABLE account_links ADD COLUMN IF NOT EXISTS paid_at timestamptz',
  'ALTER TABLE account_links DROP CONSTRAINT IF EXISTS account_links_status_check',
  "ALTER TABLE account_links ADD CONSTRAINT account_links_status_check CHECK (status IN ('PENDING','UNPAID','ACTIVE','ENDED'))",
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS ref_code text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by uuid REFERENCES users(id)',
  'CREATE UNIQUE INDEX IF NOT EXISTS users_ref_code_uniq ON users (ref_code)',
  `CREATE TABLE IF NOT EXISTS referral_rewards (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), referrer_id uuid NOT NULL REFERENCES users(id),
     referred_id uuid NOT NULL UNIQUE REFERENCES users(id), order_id uuid NOT NULL REFERENCES orders(id), amount numeric(18,6) NOT NULL,
     asset text NOT NULL DEFAULT 'USDT', status text NOT NULL DEFAULT 'EARNED' CHECK (status IN ('EARNED','PAID')), paid_at timestamptz,
     paid_by uuid REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now())`,
  'CREATE INDEX IF NOT EXISTS referral_rewards_referrer ON referral_rewards (referrer_id, created_at DESC)',
  'ALTER TABLE referral_rewards ADD COLUMN IF NOT EXISTS requested_at timestamptz',
  'ALTER TABLE referral_rewards DROP CONSTRAINT IF EXISTS referral_rewards_status_check',
  "ALTER TABLE referral_rewards ADD CONSTRAINT referral_rewards_status_check CHECK (status IN ('EARNED','REQUESTED','PAID','CREDITED'))",
  'ALTER TABLE ads ADD COLUMN IF NOT EXISTS public_at timestamptz NOT NULL DEFAULT now()', 'ALTER TABLE ads ADD COLUMN IF NOT EXISTS sender boolean NOT NULL DEFAULT false',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS entrepreneur_at timestamptz', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at timestamptz',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS sent_before boolean', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS sent_with text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS is_agent boolean NOT NULL DEFAULT false', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_net text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_code text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS sent_fee_100 numeric(10,2)', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS survey_at timestamptz',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS gas_sent_at timestamptz',
  `CREATE TABLE IF NOT EXISTS track_events (id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), user_id uuid, anon text, kind text NOT NULL, page text, ms integer, data jsonb)`,
  'CREATE INDEX IF NOT EXISTS track_events_at ON track_events (at)', 'CREATE INDEX IF NOT EXISTS track_events_kind ON track_events (kind, at)',
  'CREATE TABLE IF NOT EXISTS login_handoffs (code text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), expires_at timestamptz NOT NULL, used_at timestamptz)',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS fee_credit_used numeric(18,6) NOT NULL DEFAULT 0', 'ALTER TABLE orders ADD COLUMN IF NOT EXISTS biz_fee numeric(18,6) NOT NULL DEFAULT 0', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS ref_clicks integer NOT NULL DEFAULT 0',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS addr_country text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS addr_city text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS birth_date date',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS fee_credit numeric(18,6) NOT NULL DEFAULT 0', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS fee_credit_used numeric(18,6) NOT NULL DEFAULT 0',
  // Rewards earned before this change and not yet asked for become fee credit (rewards already REQUESTED or PAID stay as they are).
  `WITH m AS (UPDATE referral_rewards SET status='CREDITED' WHERE status='EARNED' RETURNING referrer_id, amount)
   UPDATE users u SET fee_credit = u.fee_credit + s.t FROM (SELECT referrer_id, SUM(amount) t FROM m GROUP BY referrer_id) s WHERE u.id=s.referrer_id`,
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS away_from timestamptz', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS away_until timestamptz',
  `CREATE TABLE IF NOT EXISTS reservations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ad_id uuid NOT NULL REFERENCES ads(id), user_id uuid NOT NULL REFERENCES users(id),
     amount numeric(18,6) NOT NULL CHECK (amount > 0), want_at timestamptz,
     state text NOT NULL DEFAULT 'WAITING' CHECK (state IN ('WAITING','NOTIFIED','USED','CANCELLED','EXPIRED')), notified_at timestamptz,
     expires_at timestamptz NOT NULL, order_id uuid REFERENCES orders(id), created_at timestamptz NOT NULL DEFAULT now())`,
  "CREATE UNIQUE INDEX IF NOT EXISTS reservations_one_active ON reservations (ad_id, user_id) WHERE state IN ('WAITING','NOTIFIED')",
  'CREATE INDEX IF NOT EXISTS reservations_ad ON reservations (ad_id, state)',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS pw_hash text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS pw_fails int NOT NULL DEFAULT 0',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS pw_locked_until timestamptz',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS business_status text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS business_name text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS business_type text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS business_reg text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS business_note text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS business_at timestamptz',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS business_reviewed_at timestamptz',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS cover bytea', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS cover_mime text',
  'ALTER TABLE kyc ADD COLUMN IF NOT EXISTS auto_status text', 'ALTER TABLE kyc ADD COLUMN IF NOT EXISTS auto_result jsonb',
  'ALTER TABLE kyc ADD COLUMN IF NOT EXISTS auto_at timestamptz', 'ALTER TABLE kyc ADD COLUMN IF NOT EXISTS face_vec real[]',
  `CREATE TABLE IF NOT EXISTS support_tickets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid REFERENCES users(id), contact text, lang text, message text NOT NULL,
     page text, reply text, replied_by uuid REFERENCES users(id), replied_at timestamptz, status text NOT NULL DEFAULT 'OPEN', created_at timestamptz NOT NULL DEFAULT now())`,
  'CREATE TABLE IF NOT EXISTS app_settings (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())',
  'ALTER TABLE payment_methods ADD COLUMN IF NOT EXISTS is_receiver boolean NOT NULL DEFAULT false',
  'ALTER TABLE payment_methods ADD COLUMN IF NOT EXISTS receiver_phone text',
  'ALTER TABLE payment_methods ADD COLUMN IF NOT EXISTS paid_until timestamptz',
  'ALTER TABLE payment_methods ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true',
  'ALTER TABLE payment_methods DROP CONSTRAINT IF EXISTS payment_methods_type_account_ref_key',
  'CREATE UNIQUE INDEX IF NOT EXISTS payment_methods_account_uniq ON payment_methods (type, account_ref) WHERE NOT is_receiver',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS receiver_token_hash text', 'ALTER TABLE orders ADD COLUMN IF NOT EXISTS receiver_said text',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS receiver_at timestamptz',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS lock_fee numeric(18,6) NOT NULL DEFAULT 0',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS payout_where text',
  'ALTER TABLE ads ADD COLUMN IF NOT EXISTS allow_split boolean NOT NULL DEFAULT true',
  // several named wallets per account (users.wallet_addr = the one in use)
  `CREATE TABLE IF NOT EXISTS user_wallets (addr text NOT NULL, user_id uuid NOT NULL REFERENCES users(id), name text, created_at timestamptz NOT NULL DEFAULT now())`,
  'CREATE UNIQUE INDEX IF NOT EXISTS user_wallets_addr ON user_wallets (lower(addr))',
  'CREATE INDEX IF NOT EXISTS user_wallets_user ON user_wallets (user_id)',
  "INSERT INTO user_wallets (addr, user_id, name) SELECT wallet_addr, id, 'Wallet 1' FROM users WHERE wallet_addr IS NOT NULL ON CONFLICT DO NOTHING",
  'ALTER TABLE ads ADD COLUMN IF NOT EXISTS wallet_addr text',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS seller_addr text',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_addr text',
  "UPDATE ads a SET wallet_addr = u.wallet_addr FROM users u WHERE a.user_id = u.id AND a.wallet_addr IS NULL AND a.side = 'SELL' AND a.lock_mode = 'NOW' AND a.status <> 'CLOSED'",
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS email text', 'ALTER TABLE otp_codes ADD COLUMN IF NOT EXISTS email text',
  'CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (lower(email)) WHERE email IS NOT NULL',
  // Business profiles, terms, payment-delay protection
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_at timestamptz',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS department text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS area text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS response_min smallint',
  'ALTER TABLE ratings ADD COLUMN IF NOT EXISTS comment text',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at timestamptz',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS seller_eta_min smallint',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS seller_eta_at timestamptz',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS delay_until timestamptz',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS delay_count smallint NOT NULL DEFAULT 0',
  'CREATE TABLE IF NOT EXISTS user_photos (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id), mime text NOT NULL, size int NOT NULL, data bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now())',
  'CREATE INDEX IF NOT EXISTS user_photos_user ON user_photos (user_id, created_at)',
  'CREATE TABLE IF NOT EXISTS provider_status (provider text PRIMARY KEY, down boolean NOT NULL DEFAULT false, note text, updated_by uuid REFERENCES users(id), updated_at timestamptz NOT NULL DEFAULT now())',
  "CREATE TABLE IF NOT EXISTS order_reports (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders(id), reporter_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL, note text, status text NOT NULL DEFAULT 'OPEN', created_at timestamptz NOT NULL DEFAULT now())",
  `CREATE TABLE IF NOT EXISTS account_links (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid NOT NULL REFERENCES users(id), member_id uuid NOT NULL REFERENCES users(id),
     payment_method_id uuid, status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACTIVE','ENDED')), paid_until timestamptz, created_at timestamptz NOT NULL DEFAULT now(), CHECK (owner_id <> member_id))`,
  "CREATE UNIQUE INDEX IF NOT EXISTS account_links_open ON account_links (owner_id, member_id) WHERE status <> 'ENDED'",
  'UPDATE payment_methods SET active=false WHERE is_receiver', // old unregistered family receivers are gone
  "UPDATE ads SET pay_types = ARRAY[pay_type::text] WHERE pay_types IS NULL",
  "UPDATE ads SET pay_methods = ARRAY[payment_method_id] WHERE pay_methods IS NULL AND payment_method_id IS NOT NULL",
  // Lock-on-match sell ads, new-ad alerts and notifications
  "ALTER TABLE ads ADD COLUMN IF NOT EXISTS lock_mode text NOT NULL DEFAULT 'NOW' CHECK (lock_mode IN ('NOW', 'MATCH'))",
  "ALTER TABLE ads ADD COLUMN IF NOT EXISTS link_views integer NOT NULL DEFAULT 0",
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS payout_where text',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS no_lock_fault boolean NOT NULL DEFAULT false',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS ad_alerts boolean NOT NULL DEFAULT true',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS alerts_sent_at timestamptz',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS alert_key text',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS notes_seen_at timestamptz',
  "ALTER TABLE users ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT 'PUBLIC'",
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS business_paid_until timestamptz',
  'ALTER TABLE ads ADD COLUMN IF NOT EXISTS flat_fee numeric(18,6) NOT NULL DEFAULT 0',
  // A buy ad from a person without an Entrepreneur account: 140 to 145, one at a time, filled by Entrepreneurs.
  'ALTER TABLE ads ADD COLUMN IF NOT EXISTS personal boolean NOT NULL DEFAULT false',
  // Official sanctions lists (UN, OFAC, UK, Canada), refreshed every day.
  'CREATE TABLE IF NOT EXISTS sanctions_names (source text NOT NULL, norm text NOT NULL, PRIMARY KEY (source, norm))',
  "CREATE INDEX IF NOT EXISTS sanctions_words ON sanctions_names USING gin (string_to_array(norm, ' '))",
  'CREATE TABLE IF NOT EXISTS sanctions_sources (source text PRIMARY KEY, label text, names int NOT NULL DEFAULT 0, ok_at timestamptz, error text, error_at timestamptz)',
  // Option C: seller-signed lock, buyer-signed "I paid", automatic release time.
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS lock_sig text',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS lock_deadline bigint',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS claim_sig text',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS claim_deadline bigint',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS claimed_chain boolean NOT NULL DEFAULT false',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS auto_release_at timestamptz',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS release_by text', 'ALTER TABLE orders ADD COLUMN IF NOT EXISTS lock_pay_by bigint',
  // Buyers who do not pay: the cover fund, the seller's compensation and the buyer's pause.
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS cover_fee numeric(18,6) NOT NULL DEFAULT 0', 'ALTER TABLE orders ADD COLUMN IF NOT EXISTS cover_paid numeric(18,6) NOT NULL DEFAULT 0',
  'ALTER TABLE orders ADD COLUMN IF NOT EXISTS no_pay_fault boolean NOT NULL DEFAULT false', 'ALTER TABLE orders ADD COLUMN IF NOT EXISTS pay_reminded boolean NOT NULL DEFAULT false',
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS buyer_blocked_until timestamptz',
  `CREATE TABLE IF NOT EXISTS cover_fund (id bigserial PRIMARY KEY, order_id uuid NOT NULL REFERENCES orders(id), kind text NOT NULL CHECK (kind IN ('IN','OUT')),
     user_id uuid REFERENCES users(id), amount numeric(18,6) NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (order_id, kind))`,
  // Safety: the kinds of device each account logs in from (a new one sends an alert).
  'CREATE TABLE IF NOT EXISTS login_devices (user_id uuid NOT NULL REFERENCES users(id), device text NOT NULL, first_at timestamptz NOT NULL DEFAULT now(), last_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, device))',
  `CREATE TABLE IF NOT EXISTS notifications (id bigserial PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), kind text NOT NULL,
     body text NOT NULL, link text, created_at timestamptz NOT NULL DEFAULT now())`,
  'CREATE INDEX IF NOT EXISTS notifications_user ON notifications (user_id, created_at DESC)',
  // Users who joined before alerts existed: start their alerts from now, not from the day they joined.
  'UPDATE users SET alerts_sent_at = now() WHERE alerts_sent_at IS NULL AND created_at < now() - interval \'1 day\'',
  // First ID level: room for a 100 USDT exchange (100 x 145 = 14,500 gourdes) per order.
  'UPDATE tier_limits SET max_order_htg = 15000 WHERE tier = 1 AND max_order_htg = 10000',
  'UPDATE tier_limits SET max_daily_htg = 30000 WHERE tier = 1 AND max_daily_htg = 25000',
  // Room for a 1000 USDT exchange from the start (1000 x 145 = 145,000 gourdes). The USDT is locked first, so the buyer is safe.
  'UPDATE tier_limits SET max_order_htg = GREATEST(max_order_htg, 150000), max_daily_htg = GREATEST(max_daily_htg, 300000) WHERE tier IN (1, 2)',
  // The live photo (SELFIE) taken in the app before the short video.
  'ALTER TABLE kyc_files DROP CONSTRAINT IF EXISTS kyc_files_kind_check',
  "ALTER TABLE kyc_files ADD CONSTRAINT kyc_files_kind_check CHECK (kind IN ('FRONT','BACK','VIDEO','FACE1','FACE2','FACE3','SELFIE'))",
  // The owner's three test orders (Dec 1-2, 2026) were marked "did not lock". They were tests: clear the mark. Only these three orders.
  "UPDATE orders SET no_lock_fault = false WHERE no_lock_fault AND id IN ('f2b6ce60-8f66-4317-9728-147bb9cd3a20','fe0880f2-667b-4969-8311-a54bf9df412e','642c821d-7949-45ab-b59b-2616f05fa048')",
  // Every agent is approved by hand; National Agents send a document.
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_status text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_doc bytea', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_doc_mime text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_note text', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_applied_at timestamptz', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_decided_at timestamptz', 'ALTER TABLE users ADD COLUMN IF NOT EXISTS agent_decided_by uuid', "UPDATE users SET agent_status='APPROVED', agent_decided_at=now() WHERE agent_status IS NULL AND is_agent AND agent_code IS NOT NULL AND (book='ENTREPRENEUR' OR business_status='APPROVED')",
  `CREATE TABLE IF NOT EXISTS staff_actions (id bigserial PRIMARY KEY, staff_id uuid NOT NULL REFERENCES users(id), role text NOT NULL, method text NOT NULL, path text NOT NULL, status int NOT NULL, ip text, created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS staff_actions_time ON staff_actions (created_at DESC)`,
  // Help messages can carry one picture of the screen.
  'ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS image bytea', 'ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS image_mime text', 'ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS image_key text',
  // Entrepreneurs who were here before: their free first month starts from when they became one.
  "UPDATE users SET entrepreneur_at = COALESCE(business_at, now()) WHERE entrepreneur_at IS NULL AND (book='ENTREPRENEUR' OR business_status='APPROVED')"]) await client.query(sql);
// The buy-ad form used to save receive addresses as Arbitrum while the app ran on another network (the screen showed
// the app's network name). Those addresses were meant for the app's network: fix the label.
if (config.escrowNetwork && config.escrowNetwork !== 'ARBITRUM')
  await client.query(`UPDATE users SET payout_network=$1 WHERE payout_network='ARBITRUM' AND payout_addr LIKE '0x%'`, [config.escrowNetwork]);
// Login tokens are signed with TOKEN_SECRET. A missing or weak one would let anyone fake a login,
// so make a strong random one and keep it in the database (logins survive restarts).
await client.query('CREATE TABLE IF NOT EXISTS app_secrets (name text PRIMARY KEY, value text NOT NULL)');
if (!config.tokenSecret || config.tokenSecret === 'dev-only-secret' || config.tokenSecret.length < 32) {
  const crypto = await import('node:crypto');
  await client.query('INSERT INTO app_secrets (name, value) VALUES ($1,$2) ON CONFLICT (name) DO NOTHING', ['token_secret', crypto.randomBytes(48).toString('base64url')]);
  config.tokenSecret = (await client.query("SELECT value FROM app_secrets WHERE name='token_secret'")).rows[0].value;
  console.log('TOKEN_SECRET was missing or weak. Using a strong secret stored in the database.');
}
// The owner account is made by the server itself (ADMIN_PHONES + ADMIN_EMAIL), so the owner can log in on day one:
// phone or email, then the code arrives by email. No sign-up form needed.
{
  const emails = String(process.env.ADMIN_EMAIL || '').split(',').map((x) => x.trim().toLowerCase());
  for (const [i, phone] of config.adminPhones.entries()) {
    const email = emails[i] || null, name = process.env.OWNER_NAME || 'Ayiti P2P Owner';
    const u = (await client.query('SELECT id, email, role FROM users WHERE phone=$1', [phone])).rows[0];
    if (!u) {
      if (email && (await client.query('SELECT 1 FROM users WHERE lower(email)=$1', [email])).rowCount) { console.log('Owner email already used by another account:', phone); continue; }
      const id = (await client.query(`INSERT INTO users (phone, full_name, role, tier, email, terms_version, terms_at) VALUES ($1,$2,'ADMIN',3,$3,$4,now()) RETURNING id`,
        [phone, name, email, config.termsVersion])).rows[0].id;
      await client.query(`INSERT INTO kyc (user_id, status, id_doc_ref, name_on_id, reviewed_at) VALUES ($1,'APPROVED','owner',$2,now())`, [id, name]);
      console.log('Owner account created for', phone.slice(0, 5) + '…');
    } else {
      if (u.role !== 'ADMIN') await client.query(`UPDATE users SET role='ADMIN', tier=3 WHERE id=$1`, [u.id]);
      if (!u.email && email) {
        // The owner's email may sit on a test account the owner made with a wrong phone (no trades, no money):
        // close that account and give the email to the owner account.
        const other = (await client.query(`SELECT o.id FROM users o WHERE lower(o.email)=$1 AND o.id<>$2 AND o.role='USER'
            AND NOT EXISTS (SELECT 1 FROM orders x WHERE x.buyer_id=o.id OR x.seller_id=o.id) AND NOT EXISTS (SELECT 1 FROM ads a WHERE a.user_id=o.id)
            AND NOT EXISTS (SELECT 1 FROM wallet_balances w WHERE w.user_id=o.id AND (w.available>0 OR w.locked>0))`, [email, u.id])).rows[0];
        if (other) {
          await client.query(`UPDATE users SET email=NULL, closed_at=COALESCE(closed_at, now()) WHERE id=$1`, [other.id]);
          await client.query(`UPDATE kyc SET status='REJECTED', reviewed_at=now() WHERE user_id=$1 AND status='PENDING'`, [other.id]);
          console.log('Owner email moved from an unused account to the owner account.');
        }
        await client.query('UPDATE users SET email=$2 WHERE id=$1 AND NOT EXISTS (SELECT 1 FROM users WHERE lower(email)=$2)', [u.id, email]);
      }
      if (process.env.OWNER_NAME) await client.query(`UPDATE users SET full_name=$2 WHERE id=$1 AND full_name='Ayiti P2P Owner'`, [u.id, process.env.OWNER_NAME]);
      if (process.env.OWNER_NAME) await client.query(`UPDATE kyc SET name_on_id=$2 WHERE user_id=$1 AND id_doc_ref='owner' AND name_on_id='Ayiti P2P Owner'`, [u.id, process.env.OWNER_NAME]);
    }
  }
}
await client.end();

await import('../src/server.js');
