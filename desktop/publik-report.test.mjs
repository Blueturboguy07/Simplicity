// "Report a Bug" (publikhq.com bug button contract): the wiring that a release must keep.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

describe('Report a Bug', () => {
  it('has the slug, the address and the name in the module', () => {
    const page = read('src/lib/publik/publik-report.js');
    expect(page).toContain('const APP_SLUG = "simplicity"');
    expect(page).toContain('/api/report');
    expect(page).toContain('Report a Bug');
  });

  it('is set up in the desktop shell, the sign-in window and the splash', () => {
    expect(read('desktop/main.mjs')).toContain('report.setupReport(');
    expect(read('desktop/publik-gate-preload.cjs')).toContain('publikReportBridge');
    expect(read('desktop/publik-gate.mjs')).toContain('PublikReport.mount(');
    expect(read('desktop/splash.html')).toContain('PublikReport.mount(');
    expect(read('electron-builder.cjs')).toContain('src/lib/publik/publik-report.js');
  });

  it('has the onboarding step on the main page', () => {
    expect(read('src/app/layout.tsx')).toContain('<FeedbackStep />');
    expect(read('src/components/FeedbackStep.tsx')).toContain('PublikReport.step(');
    expect(read('src/lib/publik/publik-report.js')).toContain('Found a bug? Have an idea?');
  });

  it('can be released with another notary profile', () => {
    expect(read('scripts/publik-release.sh')).toContain('NOTARY_PROFILE="${NOTARY_PROFILE:-publik}"');
  });

  it('is on every main page', () => {
    for (const file of [
      'src/components/EmptyChat.tsx',
      'src/components/Navbar.tsx',
      'src/components/ChatWindow.tsx',
      'src/components/Setup/SetupWizard.tsx',
      'src/app/discover/page.tsx',
      'src/app/library/page.tsx',
    ]) expect(read(file), file).toContain('<BugButton');
  });
});
