// Requires a dedicated server-side pool; restricted role is assumed inside each transaction.
// This module must not be wired to a live endpoint until migrations and recovery are tested.
export function createOwnerDb(pool) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('dedicated pool required');
  async function transaction(operation) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SET LOCAL ROLE lahza_onboarding');
      const result = await operation(c);
      await c.query('COMMIT');
      return result;
    } catch (error) {
      try { await c.query('ROLLBACK'); } catch {}
      throw error;
    } finally { c.release(); }
  }
  return {
    recordVerifiedSignup(input) {
      return transaction(async c => {
        await c.query('SELECT app.record_verified_signup($1,$2,$3,$4)',
          [input.owner.id,input.owner.email,input.fullName,input.phone]);
      });
    },
    createVenue(input) {
      return transaction(async c => {
        const result = await c.query('SELECT venue_id, trial_end FROM app.provision_owner_venue($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [input.owner.id,input.owner.email,input.fullName,input.phone,input.slug,input.venueName,input.hashes.manager,input.hashes.cashier,input.hashes.kitchen]);
        if (result.rows.length !== 1) throw new Error('provision response invalid');
        await c.query('SELECT app.clear_completed_signup($1)',[input.owner.id]);
        return {id:result.rows[0].venue_id,slug:input.slug,trialEndsAt:result.rows[0].trial_end};
      });
    },
    lookupVenue(owner) {
      return transaction(async c => {
        const result = await c.query('SELECT slug, venue_status, owner_name FROM app.owner_venue_lookup($1)',[owner.id]);
        return result.rows[0] || null;
      });
    },
    reserveRecoveryAttempt(owner,kind) {
      return transaction(async c => {
        await c.query('SELECT app.reserve_owner_recovery_attempt($1,$2)',[owner.id,kind]);
      });
    },
    resetManager(input) {
      return transaction(async c => {
        const result = await c.query('SELECT venue_slug FROM app.reset_owner_manager($1,$2)',[input.owner.id,input.managerHash]);
        if (result.rows.length !== 1) throw new Error('reset response invalid');
        return {slug:result.rows[0].venue_slug};
      });
    }
  };
}
