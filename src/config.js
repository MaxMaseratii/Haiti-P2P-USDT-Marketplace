const num = (k, d) => (process.env[k] !== undefined ? Number(process.env[k]) : d);
const str = (k, d) => process.env[k] ?? d;

export const config = {
  port: num('PORT', 3000),
  databaseUrl: str('DATABASE_URL', 'postgres://postgres:postgres@localhost:5432/haiti_p2p'),
  tokenSecret: str('TOKEN_SECRET', 'dev-only-secret'),
  escrowMode: str('ESCROW_MODE', 'MOCK'),
  requireHaitiGeo: str('REQUIRE_HAITI_GEO', 'false') === 'true',
  countryHeader: str('COUNTRY_HEADER', 'cf-ipcountry').toLowerCase(),
  lockTimeoutMin: num('LOCK_TIMEOUT_MIN', 10),
  payWindowMin: num('PAY_WINDOW_MIN', 30),
  payGraceMin: num('PAY_GRACE_MIN', 10),
  payReminderMin: num('PAY_REMINDER_MIN', 10),          // remind the buyer this many minutes before the payment time ends
  // The buyer pays the network fee twice: one part pays this order, the other goes into the cover fund.
  // When a buyer does not pay, the seller gets one network fee back from the cover fund (as fee credit).
  coverFee: str('COVER_FEE', 'on') !== 'off',
  buyerStrikeMax: num('BUYER_STRIKE_MAX', 3),          // unpaid orders in the window below that pause buying
  buyerStrikeHours: num('BUYER_STRIKE_HOURS', 24),
  buyerBanHours: num('BUYER_BAN_HOURS', 24),           // how long buying stays paused
  sellerReplyMin: num('SELLER_REPLY_MIN', 30),
  evidenceHours: num('EVIDENCE_HOURS', 24),
  feeRate: str('FEE_RATE', '0.005'),
  ownerNoFee: str('OWNER_NO_FEE', 'off') === 'on',     // on = the owner (ADMIN) pays no seller fee on his own ads; off = he pays it like everyone, so the fee can be tested
  personalBuyMax: Number(process.env.PERSONAL_BUY_MAX_USDT || 500), // biggest buy ad a person without an Entrepreneur account can post
  senderExtraPct: str('SENDER_EXTRA_PCT', '0'),       // Resevwa Goud: extra % the diaspora pays on top (e.g. 1 = $101 for $100). It all goes into a better price for the buyer.
  diasporaFlat: str('SENDER_FEE_USDT', '0.5'),         // Resevwa Goud: the one fee the sender sees, per send, any amount (the 0.5% sits inside the amount)
  senderPrice: Number(str('SENDER_PRICE_HTG', '135')),  // Resevwa Goud price for 1 USDT. It goes up only if the daily bank rate needs more.
  firstLookMin: Number(str('FIRST_LOOK_MIN', '30')),    // a new Resevwa Goud offer: Entrepreneurs see it first this long (3 or more available)
  firstLookShortMin: Number(str('FIRST_LOOK_SHORT_MIN', '10')), // ...or this long when only 1 or 2 Entrepreneurs are available, 0 when none
  gasDrip: str('GAS_DRIP_BNB', '0.00006'),              // one time, the app sends this much gas to a checked person's wallet so the deposit works
  dualAgentHtg: num('DUAL_AGENT_HTG', 50000),
  newSellerCapHtg: num('NEW_SELLER_CAP_HTG', 10000),
  newSellerCapUsdt: num('NEW_SELLER_CAP_USDT', 1000), // until 5 finished exchanges: at most 1000 USDT each time
  workerIntervalSec: num('WORKER_INTERVAL_SEC', 15),
  sanctionsFile: str('SANCTIONS_FILE', 'data/sanctions.txt'),
  // mock = code 000000, nothing is sent. twilio = real SMS (set the TWILIO_* values).
  // With SMS_PROVIDER=mock, everybody's code is 000000. Staff and owner accounts must use this secret 6-digit code instead.
  apiRateLimit: num('API_RATE_LIMIT', 600),          // API calls per IP per 5 minutes
  // Websites allowed to call the API from a browser (your admin dashboard on maxmaserati.com).
  // Country phone codes we refuse (full sanctions): Cuba, Iran, North Korea, Syria.
  blockedCountryCodes: str('BLOCKED_COUNTRY_CODES', '53,98,850,963').split(',').map((x) => x.trim()).filter(Boolean),
  // Extra accounts to receive into (another verified person's MonCash/NatCash/bank): one-time price per account, and how many are free.
  linkFeeUsdt: str('LINK_FEE_USDT', '2.50'),
  linkFree: num('LINK_FREE', 0),
  // The public address of the app, used in SMS links. Render fills RENDER_EXTERNAL_URL by itself.
  publicUrl: str('PUBLIC_URL', process.env.RENDER_EXTERNAL_URL || ''),
  // The address put in emails, texts and share links. ayitip2p.com unless PUBLIC_URL says otherwise.
  siteUrl: str('PUBLIC_URL', 'https://ayitip2p.com').replace(/\/+$/, ''),
  adminOrigins: str('ADMIN_ORIGINS', 'https://www.maxmaserati.com,https://maxmaserati.com').split(',').map((x) => x.trim()).filter(Boolean),
  adminLoginCode: str('ADMIN_LOGIN_CODE', ''),
  smsProvider: str('SMS_PROVIDER', 'mock'),           // mock | twilio | email (codes by email through Brevo, free up to 300 a day)
  brevoKey: str('BREVO_API_KEY', ''),
  // Buy USDT with a card (Transak). STAGING = test cards only; PRODUCTION after Transak approves the company (KYB).
  // The API key is public (it is in every widget link). The secret stays only here, on the server.
  transakEnv: str('TRANSAK_ENV', 'STAGING').toUpperCase() === 'PRODUCTION' ? 'PRODUCTION' : 'STAGING',
  transakKey: str('TRANSAK_API_KEY', ''),
  transakSecret: str('TRANSAK_API_SECRET', ''),
  mailFrom: str('MAIL_FROM', ''),                      // a sender email verified in Brevo
  mailFromName: str('MAIL_FROM_NAME', 'Ayiti P2P'),
  twilioSid: str('TWILIO_ACCOUNT_SID', ''),
  twilioToken: str('TWILIO_AUTH_TOKEN', ''),
  twilioFrom: str('TWILIO_FROM', ''),
  twilioMessagingService: str('TWILIO_MESSAGING_SERVICE_SID', ''),
  otpTtlMin: num('OTP_TTL_MIN', 10),
  otpResendSec: num('OTP_RESEND_SEC', 60),
  otpMaxPerHour: num('OTP_MAX_PER_HOUR', 5),
  otpMaxTries: num('OTP_MAX_TRIES', 5),
  // ESCROW_MODE=EVM (smart contract). Needs all of these. USDT/USDC must be 6 decimals, or 18 on BNB Chain.
  evmRpcUrl: str('EVM_RPC_URL', ''),
  evmLogsRpcUrl: str('EVM_LOGS_RPC_URL', ''),       // where to read old blocks; empty = the free public Arbitrum server
  evmChainId: num('EVM_CHAIN_ID', 0),
  evmContract: str('EVM_ESCROW_ADDRESS', ''),
  evmStartBlock: num('EVM_START_BLOCK', 0),
  evmConfirmations: num('EVM_CONFIRMATIONS', 3),     // blocks to wait before a deposit counts
  operatorKey: str('OPERATOR_PRIVATE_KEY', ''),      // app key: reserve, lock, cancel unpaid orders
  // Option C: the seller signs every lock, the buyer signs "I paid", a deadline releases, an independent firm decides disputes.
  // 'auto' = on when the contract at EVM_ESCROW_ADDRESS is P2PEscrowC. 'on' also turns it on in test mode.
  optionC: str('OPTION_C', 'auto'),
  releaseWindowHours: num('RELEASE_WINDOW_HOURS', 12),
  claimBufferMin: num('CLAIM_BUFFER_MIN', 15),          // extra minutes on the chain's pay-by time so a last-second "I paid" still reaches it  // test mode; on a chain the contract's own window is used
  arbiterKey: str('ARBITER_PRIVATE_KEY', ''),        // optional. Better: keep it off the server (see README)
  tokenUsdt: str('TOKEN_USDT', ''),
  tokenUsdc: str('TOKEN_USDC', ''),
  escrowNetwork: str('ESCROW_NETWORK', 'ARBITRUM'),
  termsVersion: '2026-12-03.3',                          // bump when the terms change: everybody must accept again
  disputeWaitMin: num('DISPUTE_WAIT_MIN', 20),        // after "I paid", wait this long before a dispute can open (payments can be slow)
  delayHoldMin: num('DELAY_HOLD_MIN', 120),           // "payment network delay": each press adds this much time
  delayMaxHours: num('DELAY_MAX_HOURS', 24),          // ...up to this long after "I paid"
  reserveWaitHours: Number(str('RESERVE_WAIT_HOURS', '72')),   // a reservation waits this long for the seller to come back
  reserveHoldHours: Number(str('RESERVE_HOLD_HOURS', '12')),   // after the seller is back, the reserved amount is kept this long
  referralReward: str('REFERRAL_REWARD_USDT', '0.5'),   // paid to the person who invited someone, when that person finishes their first order
  referralMinWithdraw: str('REFERRAL_MIN_WITHDRAW_USDT', '25'), // the inviter can ask to be paid from this much
  referralMinOrder: str('REFERRAL_MIN_ORDER_USDT', '2'),  // the first order must be at least this big (stops tiny fake orders)
  lockFee: str('LOCK_FEE_USDT', ''),                 // empty = the real gas for locking and releasing. A number forces that fee.
  businessMonth: str('BUSINESS_MONTH_USDT', '2'),
  casualSellMax: Number(process.env.CASUAL_SELL_MAX_USDT || 500), // a non-agent in Haiti may post this much in sell ads every 30 days
  overseasAgentMin: num('OVERSEAS_AGENT_MIN_USDT', 250), // an International Agent keeps at least this much USDT/USDC in the account to post ads
  agentMonth: str('AGENT_MONTH_USDT', '3'),          // both kinds of agent pay this each month instead    // Entrepreneurs: free the first month, then this each month once they have made a deal
  withdrawFee: str('WITHDRAW_FEE_USDT', ''),         // empty = the real gas for one withdraw. A number forces that fee.
  pgSsl: str('PGSSL', '') === 'true',                // true for hosted databases that need SSL
  adminPhones: str('ADMIN_PHONES', '').split(',').map((x) => x.trim()).filter(Boolean), // these phones become ADMIN when they sign up
  uploadDir: str('UPLOAD_DIR', 'uploads'),
  maxUploadBytes: num('MAX_UPLOAD_BYTES', 4 * 1024 * 1024),
  platformUserId: '00000000-0000-0000-0000-000000000001',
  // Lock-on-match sell ads: the seller has this long to lock after a buyer orders.
  matchLockMin: num('MATCH_LOCK_MIN', 30),
  // A seller who misses this many locks in MATCH_STRIKE_DAYS days cannot use lock-on-match ads for MATCH_BAN_DAYS days.
  matchStrikeMax: num('MATCH_STRIKE_MAX', 3),
  matchStrikeDays: num('MATCH_STRIKE_DAYS', 30),
  matchBanDays: num('MATCH_BAN_DAYS', 7),
  // New-ad emails: at most one email per person every ALERT_COOLDOWN_MIN minutes (new ads in that time come together),
  // and at most ALERT_EMAILS_PER_TICK emails per worker round (Brevo free plan: 300 emails a day).
  alertCooldownMin: num('ALERT_COOLDOWN_MIN', 30),
  alertEmailsPerTick: num('ALERT_EMAILS_PER_TICK', 50),
};

export const isMock = () => config.escrowMode === 'MOCK';
export const isMockEscrow = isMock;
export const isMockSms = () => config.smsProvider === 'mock';
