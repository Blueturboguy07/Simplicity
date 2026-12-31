import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import CouncilBlock from './CouncilBlock';
import type { CouncilBlock as Block } from '@/lib/types';

/* A publik member and the estimate of a council with one show no dollar
   amount. A council on the user's own keys keeps both. */
const html = (providerType: string, status: 'done' | 'streaming') =>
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
                cost: 0.0042,
                free: false,
              },
            ],
            chairName: 'Model',
            chairStatus: 'pending',
            costEstimate: { totalUSD: 0.02, free: false, perMember: [] },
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
});
