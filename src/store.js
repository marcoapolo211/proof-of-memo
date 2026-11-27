'use strict';

/**
 * In memory store. Any object with the same async methods can replace it
 * (Redis, SQL, a JSON file), which is what makes the store pluggable.
 */
class MemoryStore {
  constructor() {
    this.pending = new Map();   // id to pending record
    this.usedTx = new Map();    // tx hash to time it was used
    this.verified = new Map();  // address to verification record
  }
  async putPending(p) { this.pending.set(p.id, { ...p }); }
  async getPending(id) { const p = this.pending.get(id); return p ? { ...p } : null; }
  async updatePending(id, patch) { const p = this.pending.get(id); if (p) Object.assign(p, patch); }
  async pendingForAddress(address) { return [...this.pending.values()].filter((p) => p.address === address).map((p) => ({ ...p })); }
  async deletePending(id) { this.pending.delete(id); }
  async allPending() { return [...this.pending.values()].map((p) => ({ ...p })); }

  async isUsedTx(hash) { return this.usedTx.has(hash); }
  async markUsedTx(hash, at) { this.usedTx.set(hash, at); }
  async pruneUsedTx(olderThan) { for (const [h, t] of this.usedTx) if (t < olderThan) this.usedTx.delete(h); }

  async setVerified(address, v) { this.verified.set(address, { ...v }); }
  async getVerified(address) { const v = this.verified.get(address); return v ? { ...v } : null; }
}

module.exports = { MemoryStore };
