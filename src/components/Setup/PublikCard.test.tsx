import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import PublikCard from './PublikCard';
import { PublikBannerView } from '@/components/Publik/PublikBanner';
import { bannerFor, WHY_IT_COSTS } from '@/lib/publik/cta';
import type { PublikStatus } from '@/lib/publik/types';

/* The first-run card right after `POST /installs` (CONTRACT §12.1),
   rendered to markup the way the wizard renders it. What the mint response
   says is what the card shows: the amount, the claim_url, nothing else. */

/* publik policy (founder, 2026-09-28): an install mints at $0.00. The
   $0.05 free-use starter is granted once per publik account, on link. */
const mintResponse = {
  claim_url: 'https://publikhq.com/claim/HK7F-2QWD',
  claim_state: 'anonymous' as const,
  starter_micros: 0,
  balance_micros: 0,
};

/* GET /api/publik after the mint above (status.ts) */
const afterMint = (over: Partial<PublikStatus> = {}): PublikStatus => ({
  available: true,
  state: 'active',
  connected: true,
  providerId: 'p1',
  disclosureVersion: 1,
  disclosureCurrent: true,
  claimUrl: mintResponse.claim_url,
  addCreditUrl: null,
  topUpUrl: mintResponse.claim_url,
  claimState: mintResponse.claim_state,
  balanceMicros: mintResponse.balance_micros,
  starterRemainingMicros: mintResponse.starter_micros,
  starterGrantMicros: mintResponse.starter_micros,
  creditError: null,
  ctaSeen: false,
  week: { usedMicros: null, budgetMicros: null, resetsAt: null },
  lastError: null,
  ...over,
});

const noop = async () => undefined;

const render = (status: PublikStatus) =>
  renderToStaticMarkup(
    <PublikCard status={status} busy={false} onAction={noop} />,
  );

const unescape = (html: string) =>
  html.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

describe('PublikCard right after provisioning', () => {
  it('(a) balance line, (b) justification, (c) primary CTA — in that order, from the response', () => {
    const html = unescape(render(afterMint()));

    const balance = html.indexOf(
      '$0.00 · link this computer for free use',
    );
    const why = html.indexOf(WHY_IT_COSTS);
    const cta = html.indexOf('Link this computer & pick a plan');
    expect(balance).toBeGreaterThan(-1);
    expect(why).toBeGreaterThan(balance);
    expect(cta).toBeGreaterThan(why);
  });

  it('the CTA is a link to the response claim_url, opened outside the app', () => {
    const html = unescape(render(afterMint()));
    expect(html).toMatch(
      /<a[^>]*data-testid="publik-plan-cta"[^>]*href="https:\/\/publikhq\.com\/claim\/HK7F-2QWD"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/,
    );
  });

  it('the amount follows the response, never a constant', () => {
    const html = render(
      afterMint({ starterRemainingMicros: 500000, balanceMicros: 500000 }),
    );
    expect(html).toContain('Free starter usage available');
    expect(html).not.toContain('$0.00 · link this computer');
  });

  it('a claim_url off publikhq.com is dropped from the markup', () => {
    const html = unescape(
      render(
        afterMint({
          claimUrl: 'https://publikhq.com.evil.example/claim/HK7F-2QWD',
          topUpUrl: 'https://publikhq.com.evil.example/claim/HK7F-2QWD',
        }),
      ),
    );
    expect(html).not.toContain('evil.example');
    expect(html).toMatch(
      /data-testid="publik-plan-cta"[^>]*href="https:\/\/publikhq\.com\/dashboard\/api"/,
    );
  });

  it('offers "Later" until the CTA has been acknowledged, and keeps the primary button after', () => {
    const first = render(afterMint());
    expect(first).toMatch(/<button[^>]*>[^<]*Later<\/button>/);
    expect(first).toContain('Link this computer &amp; pick a plan');

    const later = render(afterMint({ ctaSeen: true }));
    expect(later).not.toMatch(/<button[^>]*>[^<]*Later<\/button>/);
    expect(later).toContain('Link this computer &amp; pick a plan');
    /* the justification collapses into the toggle, it does not disappear */
    expect(later).toContain('Why it costs money');
  });

  it('already claimed on the mint → "Manage plan" to the dashboard', () => {
    const html = render(afterMint({ claimState: 'claimed' }));
    expect(html).toContain('Manage plan');
    expect(html).toMatch(
      /data-testid="publik-plan-cta"[^>]*href="https:\/\/publikhq\.com\/dashboard\/api"/,
    );
    expect(html).not.toContain('Link this computer');
  });

  it('the pending face (before the mint) still shows the disclosure and "Continue with publik API"', () => {
    const html = render(
      afterMint({
        state: 'pending',
        connected: false,
        providerId: null,
        claimUrl: null,
        topUpUrl: null,
        balanceMicros: null,
        starterRemainingMicros: null,
        starterGrantMicros: null,
      }),
    );
    expect(html).toContain('Continue with publik API');
    expect(html).toContain('Use my own key instead');
    expect(html).not.toContain('data-testid="publik-plan-cta"');
  });

  it('copy rule: "publik API", dollars, no "credits", no vendor name', () => {
    const html = unescape(render(afterMint()));
    expect(html).toContain('publik API');
    expect(html).not.toMatch(/\bcredits?\b/i);
    expect(html).not.toMatch(/OpenAI|ChatGPT|Anthropic/);
    expect(html).not.toMatch(/token/i);
  });
});

describe('use is a share, never money (owner, Dec 31 2026)', () => {
  const week = (usedMicros: number, budgetMicros: number | null) =>
    unescape(
      render(
        afterMint({
          claimState: 'claimed',
          balanceMicros: 3120000,
          week: { usedMicros, budgetMicros, resetsAt: null },
        }),
      ),
    );

  it('with a plan: the share used', () => {
    const html = week(1200000, 4620000);
    expect(html).toContain('26% of your plan used');
    expect(html).not.toMatch(/\$1\.20|\$4\.62|this week/i);
    expect(html).not.toContain('$3.12'); // with a plan, no balance
  });

  it('with no plan: nothing about use, and no empty separator', () => {
    const html = week(680000, null);
    expect(html).not.toMatch(/\$0\.68|used/);
    expect(html).toContain('Linked to your publik account</p>');
  });
});

it('publik did not answer yet: the card does not say that the computer is not linked', () => {
  const html = unescape(render(afterMint({ claimState: null, balanceMicros: null, starterRemainingMicros: null })));
  expect(html).toContain('Ready</p>');
  expect(html).not.toContain('not linked');
});

describe('PublikBannerView', () => {
  it('renders the response message and exactly one link (top_up_url)', () => {
    const banner = bannerFor(
      afterMint({
        creditError: {
          message:
            'Not enough publik credit for this request. Link this computer and pick a plan at the link below, or use your own key.',
          topUpUrl: 'https://publikhq.com/claim/HK7F-2QWD',
        },
      }),
    )!;
    const html = unescape(renderToStaticMarkup(<PublikBannerView banner={banner} />));
    expect(html).toContain(banner.message);
    expect(html.match(/<a\s/g)).toHaveLength(1);
    expect(html).toMatch(/href="https:\/\/publikhq\.com\/claim\/HK7F-2QWD"/);
  });

  it('low starter: no amount, one link', () => {
    const banner = bannerFor(
      afterMint({
        claimState: 'claimed',
        starterGrantMicros: 50000,
        starterRemainingMicros: 8000,
        balanceMicros: 8000,
      }),
    )!;
    const html = unescape(renderToStaticMarkup(<PublikBannerView banner={banner} />));
    expect(html).toContain('Your free starter usage is almost used up.');
    expect(html.match(/<a\s/g)).toHaveLength(1);
    expect(html).toContain('Add a plan or a pack');
  });
});
