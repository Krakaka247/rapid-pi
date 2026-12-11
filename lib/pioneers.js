const crypto = require("crypto");
const db = require("../db");

const TIERS = [
  { name: "Platinum", minMiles: 5000, mult: 1.5, perk: "10% Partner Parts Rebate & VIP Dispatch" },
  { name: "Gold", minMiles: 2500, mult: 1.3, perk: "5% Partner Parts Rebate & Priority Match" },
  { name: "Silver", minMiles: 1000, mult: 1.15, perk: "Priority Driver & Garage Matching" },
  { name: "Bronze", minMiles: 0, mult: 1.0, perk: "Standard 25 Miles / Pi + Alert Rewards" },
];

function normalizeUsername(username) {
  return String(username || "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
}

function computeTier(miles) {
  const m = Number(miles) || 0;
  return TIERS.find((t) => m >= t.minMiles) || TIERS[TIERS.length - 1];
}

function nextTierInfo(miles) {
  const m = Number(miles) || 0;
  const ascending = [...TIERS].reverse();
  const next = ascending.find((t) => t.minMiles > m);
  if (!next) return { nextTier: null, milesNeeded: 0 };
  return { nextTier: next.name, milesNeeded: next.minMiles - m };
}

async function ensurePioneer(username, client = null) {
  const u = normalizeUsername(username);
  if (!u) {
    const err = new Error("Valid Pi username required.");
    err.status = 400;
    throw err;
  }
  const exec = client ? client.query.bind(client) : db.query;
  const inserted = await exec(
    `INSERT INTO pioneers (username, miles, badges)
     VALUES ($1, 250, '["Early Pioneer"]'::jsonb)
     ON CONFLICT (username) DO NOTHING
     RETURNING username`,
    [u]
  );
  if (inserted.rows.length > 0) {
    await exec(
      `INSERT INTO miles_ledger (username, delta, reason, meta)
       VALUES ($1, 250, $2, $3::jsonb)`,
      [u, "Welcome Pioneer Bonus", JSON.stringify({ type: "starter" })]
    );
  }
  const res = await exec(`SELECT * FROM pioneers WHERE username = $1`, [u]);
  return res.rows[0];
}

async function addBadge(username, badge, client = null) {
  const u = normalizeUsername(username);
  const exec = client ? client.query.bind(client) : db.query;
  await exec(
    `UPDATE pioneers
     SET badges = CASE
       WHEN NOT (badges ? $2) THEN badges || jsonb_build_array($2::text)
       ELSE badges
     END,
     updated_at = NOW()
     WHERE username = $1`,
    [u, badge]
  );
}

async function awardMiles(username, delta, reason, meta = {}, client = null) {
  const u = normalizeUsername(username);
  if (!u) return null;
  await ensurePioneer(u, client);
  const exec = client ? client.query.bind(client) : db.query;
  const res = await exec(
    `UPDATE pioneers
     SET miles = GREATEST(0, miles + $2), updated_at = NOW()
     WHERE username = $1
     RETURNING *`,
    [u, Math.round(delta)]
  );
  await exec(
    `INSERT INTO miles_ledger (username, delta, reason, meta)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [u, Math.round(delta), reason, JSON.stringify(meta)]
  );
  return res.rows[0];
}

async function getPioneerProfile(username) {
  const u = normalizeUsername(username);
  const pioneer = await ensurePioneer(u);
  const [ledgerRes, voucherRes] = await Promise.all([
    db.query(
      `SELECT id, delta, reason, meta, created_at
       FROM miles_ledger
       WHERE username = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 30`,
      [u]
    ),
    db.query(
      `SELECT code, reward_type, title, discount_pi, status, created_at, used_at
       FROM vouchers
       WHERE username = $1
       ORDER BY created_at DESC
       LIMIT 20`,
      [u]
    ),
  ]);

  const tier = computeTier(pioneer.miles);
  const next = nextTierInfo(pioneer.miles);

  return {
    username: pioneer.username,
    miles: Number(pioneer.miles),
    txCount: Number(pioneer.tx_count),
    totalPiSpent: Number(pioneer.total_pi_spent || 0),
    tier: tier.name,
    multiplier: tier.mult,
    tierPerk: tier.perk,
    nextTier: next.nextTier,
    milesToNextTier: next.milesNeeded,
    referredBy: pioneer.referred_by,
    referrals: Array.isArray(pioneer.referrals) ? pioneer.referrals : [],
    badges: Array.isArray(pioneer.badges) ? pioneer.badges : ["Early Pioneer"],
    prioritySosPasses: Number(pioneer.priority_sos_passes || 0),
    vouchers: voucherRes.rows.map((v) => ({
      code: v.code,
      rewardType: v.reward_type,
      title: v.title,
      discountPi: Number(v.discount_pi),
      status: v.status,
      createdAt: v.created_at,
      usedAt: v.used_at,
    })),
    history: ledgerRes.rows.map((h) => ({
      id: h.id,
      delta: Number(h.delta),
      reason: h.reason,
      meta: h.meta,
      createdAt: h.created_at,
    })),
  };
}

async function claimReferral(username, referrerInput) {
  const u = normalizeUsername(username);
  const ref = normalizeUsername(referrerInput);
  if (!u) {
    const err = new Error("Connect your Pi Wallet first.");
    err.status = 400;
    throw err;
  }
  if (!ref || ref.length < 2) {
    const err = new Error("Enter a valid friend Pi username.");
    err.status = 400;
    throw err;
  }
  if (u === ref) {
    const err = new Error("You cannot redeem your own referral code.");
    err.status = 400;
    throw err;
  }

  return db.withTransaction(async (client) => {
    const me = await ensurePioneer(u, client);
    if (me.referred_by) {
      const err = new Error(`Referral already claimed (@${me.referred_by}).`);
      err.status = 409;
      throw err;
    }
    await ensurePioneer(ref, client);

    await client.query(
      `UPDATE pioneers SET referred_by = $2, updated_at = NOW() WHERE username = $1`,
      [u, ref]
    );
    await client.query(
      `UPDATE pioneers
       SET referrals = CASE
         WHEN NOT (referrals ? $2) THEN referrals || jsonb_build_array($2::text)
         ELSE referrals
       END,
       updated_at = NOW()
       WHERE username = $1`,
      [ref, u]
    );

    await awardMiles(u, 250, `Referral claimed (@${ref})`, { type: "referral", with: ref }, client);
    await awardMiles(ref, 250, `Invited @${u}`, { type: "referral", with: u }, client);
    await addBadge(ref, "Network Builder", client);
    await addBadge(u, "Network Builder", client);

    return { ok: true, bonus: 250, referredBy: ref };
  });
}

const REDEEM_OFFERS = {
  ride_discount_2pi: {
    cost: 500,
    title: "2 Pi Ride & SOS Voucher",
    discountPi: 2.0,
    prefix: "RPD2",
  },
  priority_sos: {
    cost: 800,
    title: "Priority SOS Dispatch Pass",
    discountPi: 0,
    prefix: "RPDSOS",
  },
  obd_scan: {
    cost: 1200,
    title: "Free OBD Diagnostic Scan (7 Pi)",
    discountPi: 7.0,
    prefix: "RPDOBD",
  },
};

async function redeemReward(username, offerKey) {
  const u = normalizeUsername(username);
  const offer = REDEEM_OFFERS[offerKey];
  if (!u) {
    const err = new Error("Connect your Pi Wallet first.");
    err.status = 400;
    throw err;
  }
  if (!offer) {
    const err = new Error("Unknown reward option.");
    err.status = 400;
    throw err;
  }

  return db.withTransaction(async (client) => {
    await ensurePioneer(u, client);
    const updated = await client.query(
      `UPDATE pioneers
       SET miles = miles - $2,
           priority_sos_passes = priority_sos_passes + $3,
           updated_at = NOW()
       WHERE username = $1 AND miles >= $2
       RETURNING miles, priority_sos_passes`,
      [u, offer.cost, offerKey === "priority_sos" ? 1 : 0]
    );
    if (updated.rows.length === 0) {
      const err = new Error(`Insufficient Pi Miles. Need ${offer.cost} Miles.`);
      err.status = 400;
      throw err;
    }

    const code = `${offer.prefix}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    await client.query(
      `INSERT INTO vouchers (code, username, reward_type, title, discount_pi, status)
       VALUES ($1, $2, $3, $4, $5, 'active')`,
      [code, u, offerKey, offer.title, offer.discountPi]
    );
    await client.query(
      `INSERT INTO miles_ledger (username, delta, reason, meta)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [u, -offer.cost, `Redeemed: ${offer.title}`, JSON.stringify({ code, offerKey })]
    );

    return {
      ok: true,
      code,
      reward: offer.title,
      cost: offer.cost,
      miles: Number(updated.rows[0].miles),
      prioritySosPasses: Number(updated.rows[0].priority_sos_passes),
    };
  });
}

module.exports = {
  TIERS,
  REDEEM_OFFERS,
  normalizeUsername,
  computeTier,
  ensurePioneer,
  addBadge,
  awardMiles,
  getPioneerProfile,
  claimReferral,
  redeemReward,
};
