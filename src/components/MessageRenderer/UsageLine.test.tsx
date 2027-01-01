import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import UsageLine from './UsageLine';
import type { UsageBlock } from '@/lib/types';

/* The app does not know publik's price: a publik answer shows no dollar
   amount. An answer with the user's own key still shows its cost. */
const html = (providerType: string, free = false) =>
  renderToStaticMarkup(
    <UsageLine
      block={
        {
          id: 'u1',
          type: 'usage',
          data: {
            totalCost: free ? 0 : 0.0042,
            free,
            breakdown: [
              {
                providerId: 'p1',
                providerType,
                model: 'm',
                label: 'Model',
                inputTokens: 1000,
                outputTokens: 200,
                cost: free ? null : 0.0042,
                free,
              },
            ],
          },
        } as unknown as UsageBlock
      }
    />,
  );

describe('usage line', () => {
  it('shows no dollar amount for a publik answer', () => {
    expect(html('publik')).not.toContain('$');
    expect(html('publik')).toContain('1.2k tokens');
  });
  it('shows the cost of an answer with an own key', () => {
    expect(html('openai')).toContain('~$0.0042');
  });
  it('says a Claude plan answer is on the plan, not free', () => {
    expect(html('claudecode', true)).toContain('Your plan');
    expect(html('claudecode', true)).not.toContain('Free');
  });
  it('says a local answer is free', () => {
    expect(html('ollama', true)).toContain('Free');
  });
});
