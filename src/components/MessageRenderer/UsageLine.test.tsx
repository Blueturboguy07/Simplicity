import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import UsageLine from './UsageLine';
import type { UsageBlock } from '@/lib/types';

/* The app does not know publik's price: a publik answer shows no dollar
   amount. An answer with the user's own key still shows its cost. */
const html = (providerType: string) =>
  renderToStaticMarkup(
    <UsageLine
      block={
        {
          id: 'u1',
          type: 'usage',
          data: {
            totalCost: 0.0042,
            free: false,
            breakdown: [
              {
                providerId: 'p1',
                providerType,
                model: 'm',
                label: 'Model',
                inputTokens: 1000,
                outputTokens: 200,
                cost: 0.0042,
                free: false,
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
});
