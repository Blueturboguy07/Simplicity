import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import CouncilBlock from './CouncilBlock';
import type { CouncilBlock as Block } from '@/lib/types';

/* A publik member and the estimate of a council with one show no dollar
   amount. A council on the user's own keys keeps both. */
const html = (
  providerType: string,
  status: 'done' | 'streaming',
  free = false,
) =>
  renderToStaticMarkup(
    <CouncilBlock
      block={
        {
          id: 'c1',
          type: 'council',
          data: {
            members: [
              {
                rowId: 'm1',
                name: 'Model',
                providerType,
                status,
                answer: '',
                cost: free ? null : 0.0042,
                free,
              },
            ],
            chairName: 'Model',
            chairStatus: 'pending',
            costEstimate: {
              totalUSD: free ? null : 0.02,
              free,
              perMember: [],
            },
          },
        } as unknown as Block
      }
    />,
  );

describe('model council', () => {
  it('shows no dollar amount for publik API', () => {
    expect(html('publik', 'done')).not.toContain('$');
    expect(html('publik', 'streaming')).not.toContain('$');
  });
  it('shows the cost with own keys', () => {
    expect(html('openai', 'done')).toContain('$0.0042');
    expect(html('openai', 'streaming')).toContain('~$0.02 est.');
  });
  it('says a Claude plan member is on the plan, not free', () => {
    for (const status of ['done', 'streaming'] as const) {
      expect(html('claudecode', status, true)).toContain('Your plan');
      expect(html('claudecode', status, true)).not.toContain('Free');
    }
  });
});
