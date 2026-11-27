'use strict';

const DEFAULTS = {
  restEndpoints: [],
  addressPrefix: 'core',
  denom: 'ucore',
  denomDisplay: 'TX',
  denomDecimals: 6,
  proofAmount: '1',
  codePrefix: 'CCD',
  codeLength: 6,
  codeTtlMs: 5 * 60 * 1000,
  lateCheckMs: 60 * 60 * 1000,
  clockSkewMs: 15 * 1000,
  acceptRewardClaim: true,
  verifiedTtlMs: 0, // 0 means a verification does not expire on its own
  usedTxRetentionMs: 400 * 24 * 60 * 60 * 1000,
  limits: {
    startPerIp: 8,
    startGlobal: 120,
    startWindowMs: 10 * 60 * 1000,
    statusPerIp: 40,
    statusWindowMs: 60 * 1000,
  },
  pollIntervalMs: 5000,
};

const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes)$/i.test(String(v)));

/** Build a config from environment variables (see .env.example). Unset values fall back to DEFAULTS. */
function configFromEnv(env = process.env) {
  return normalizeConfig({
    restEndpoints: String(env.POM_REST_ENDPOINTS || '').split(',').map((s) => s.trim()).filter(Boolean),
    addressPrefix: env.POM_ADDRESS_PREFIX || DEFAULTS.addressPrefix,
    denom: env.POM_DENOM || DEFAULTS.denom,
    denomDisplay: env.POM_DENOM_DISPLAY || DEFAULTS.denomDisplay,
    denomDecimals: num(env.POM_DENOM_DECIMALS, DEFAULTS.denomDecimals),
    proofAmount: env.POM_PROOF_AMOUNT || DEFAULTS.proofAmount,
    codePrefix: env.POM_CODE_PREFIX !== undefined ? env.POM_CODE_PREFIX : DEFAULTS.codePrefix,
    codeLength: num(env.POM_CODE_LENGTH, DEFAULTS.codeLength),
    codeTtlMs: num(env.POM_CODE_TTL_SECONDS, DEFAULTS.codeTtlMs / 1000) * 1000,
    lateCheckMs: num(env.POM_LATE_CHECK_SECONDS, DEFAULTS.lateCheckMs / 1000) * 1000,
    acceptRewardClaim: bool(env.POM_ACCEPT_REWARD_CLAIM, DEFAULTS.acceptRewardClaim),
    verifiedTtlMs: num(env.POM_VERIFIED_TTL_SECONDS, 0) * 1000,
    limits: {
      startPerIp: num(env.POM_LIMIT_START_PER_IP, DEFAULTS.limits.startPerIp),
      startGlobal: num(env.POM_LIMIT_START_GLOBAL, DEFAULTS.limits.startGlobal),
      startWindowMs: num(env.POM_LIMIT_START_WINDOW_SECONDS, DEFAULTS.limits.startWindowMs / 1000) * 1000,
      statusPerIp: num(env.POM_LIMIT_STATUS_PER_IP, DEFAULTS.limits.statusPerIp),
      statusWindowMs: num(env.POM_LIMIT_STATUS_WINDOW_SECONDS, DEFAULTS.limits.statusWindowMs / 1000) * 1000,
    },
  });
}

/** Merge a partial config over DEFAULTS and check it. */
function normalizeConfig(partial = {}) {
  const c = { ...DEFAULTS, ...partial, limits: { ...DEFAULTS.limits, ...(partial.limits || {}) } };
  c.codePrefix = String(c.codePrefix || '').toUpperCase();
  if (!/^[A-Z0-9]*$/.test(c.codePrefix)) throw new Error('codePrefix must use only A to Z and 0 to 9');
  if (!(c.codeLength >= 4 && c.codeLength <= 16)) throw new Error('codeLength must be between 4 and 16');
  if (!(c.codeTtlMs > 0)) throw new Error('codeTtlMs must be positive');
  c.minCodeLength = c.codePrefix.length + c.codeLength;
  return c;
}

/** Human readable amount, for example base "1" with 6 decimals gives "0.000001". */
function displayAmount(base, decimals) {
  const s = String(base).padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

module.exports = { DEFAULTS, configFromEnv, normalizeConfig, displayAmount };
