import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import UsageLine from './UsageLine';
import { usePublikStatus } from '@/lib/hooks/usePublikStatus';
import type { UsageBlock } from '@/lib/types';

vi.mock('@/lib/hooks/usePublikStatus', () => ({ usePublikStatus: vi.fn() }));

const line = (status: object | null) => {
  vi.mocked(usePublikStatus).mockReturnValue({ status } as never);
  const entry = { providerId: 'p', providerType: 'publik', model: 'm', label: 'Balanced', inputTokens: 900, outputTokens: 100, cost: null, free: false };
  const block = { id: 'b', type: 'usage', data: { totalCost: 0, breakdown: [entry], free: false } };
  return renderToStaticMarkup(<UsageLine block={block as unknown as UsageBlock} />);
};
const week = { usedMicros: 1_200_000, budgetMicros: 4_620_000, resetsAt: null };

it('under an answer: a plan shows the share, no plan shows the balance', () => {
  const plan = line({ balanceMicros: 3_120_000, onPlan: true, week });
  expect(plan).toContain('26% of your plan used');
  expect(plan).not.toContain('$');
  expect(line({ balanceMicros: 3_120_000, onPlan: false, week: { ...week, budgetMicros: null } })).toContain('publik balance $3.12');
});
