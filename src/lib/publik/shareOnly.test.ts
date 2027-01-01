import { describe, expect, it } from 'vitest';
import { balanceLine, planWords } from './cta';
import { PublikBalanceCache } from './balance';

const week = { usedMicros: 1_200_000, budgetMicros: 4_620_000, resetsAt: null };
const base = {
  claimState: 'claimed' as const,
  balanceMicros: 3_120_000,
  starterRemainingMicros: 0,
};

describe('with a plan: the share, never a dollar balance', () => {
  it('has no balance line and says the share', () => {
    const plan = { ...base, week, onPlan: true };
    expect(balanceLine(plan)).toBeNull();
    expect(planWords(plan)).toBe('26% of your plan used');
    /* Response headers name the budget before GET /wallet names the plan. */
    expect(balanceLine({ ...base, week })).toBeNull();
  });
  it('names bought extra credit without an amount', () => {
    expect(planWords({ week, onPlan: true, extraCredit: true })).toBe(
      '26% of your plan used and extra credit',
    );
  });
  it('says words when there is no share', () => {
    const none = { ...week, budgetMicros: null };
    expect(planWords({ week: none, onPlan: true })).toBe(
      'Your publik plan is active',
    );
  });
  it('keeps the dollar balance with no plan', () => {
    const noPlan = { ...base, week: { ...week, budgetMicros: null } };
    expect(planWords(noPlan)).toBeNull();
    expect(balanceLine(noPlan)).toBe('$3.12 of usage available');
  });
  it('reads the plan and the bought credit from GET /wallet', () => {
    const cache = new PublikBalanceCache();
    cache.applyWallet({
      balance_micros: 3_120_000,
      plan: { kind: 'plan' },
      pack: { remaining_micros: 2_000_000 },
    });
    expect(cache.peek()).toMatchObject({ onPlan: true, extraCredit: true });
    cache.applyWallet({ plan: { kind: 'pack' }, pack: { remaining_micros: 1 } });
    expect(cache.peek().onPlan).toBe(false);
  });
});
