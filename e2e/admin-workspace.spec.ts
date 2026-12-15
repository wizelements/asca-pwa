import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const ADMIN_EMAIL = 'e2e-admin@example.com';
const ADMIN_PASSWORD = ['E2E', 'Admin', 'Only', '2026'].join('-');

async function signIn(page: Page) {
  const response = await page.request.post('/api/auth', {
    data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  expect(response.status()).toBe(200);

  const cookies = await page.context().cookies();
  expect(cookies.some((cookie) => cookie.name === 'asca_admin_session')).toBeTruthy();

  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
}

async function markTourCompleteAndClose(page: Page) {
  await page.evaluate(() => localStorage.setItem('asca_admin_walkthrough_v2', 'complete'));
  const close = page.getByRole('button', { name: 'Close walkthrough' });
  if (await close.count()) await close.click();
}

test.describe('authenticated admin client workspace', () => {
  test('task help supports search and direct navigation', async ({ page }) => {
    await signIn(page);
    await page.goto('/admin?tour=1');
    const dialog = page.getByRole('dialog', { name: 'What do you need to do?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('searchbox', { name: 'Find a task' }).fill('photos');
    await dialog.getByRole('button', { name: 'Upload and publish photos' }).click();
    await expect(dialog.getByRole('link', { name: 'Go to this task' })).toHaveAttribute('href', '/admin/albums');
    await dialog.getByRole('button', { name: 'Close help' }).click();
    await expect(dialog).toBeHidden();
  });

  test('help page is a complete client operating guide', async ({ page }) => {
    await signIn(page);
    await markTourCompleteAndClose(page);

    await page.goto('/admin/help');
    await expect(page.getByRole('heading', { name: 'Client guide & walkthrough' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Start full walkthrough' })).toBeVisible();

    for (const section of [
      'Dashboard',
      'Messages',
      'Contacts',
      'Members',
      'Tasks',
      'Events',
      'Gallery albums',
      'Horses',
      'Page text',
      'Page images',
      'Appearance',
      'Public site settings',
      'Account',
    ]) {
      await expect(page.getByRole('heading', { name: section, exact: true })).toBeVisible();
    }

    await expect(page.getByText('Save is not verification.')).toBeVisible();
    await expect(page.getByText('Draft before publish.')).toBeVisible();
    await expect(page.getByText('Archive before delete.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Quick recipes' })).toBeVisible();
  });

  test('admin pages render one global workspace shell', async ({ page }) => {
    await signIn(page);
    await markTourCompleteAndClose(page);

    for (const route of ['/admin/albums', '/admin/horses', '/admin/categories', '/admin/media-integrity']) {
      await page.goto(route);
      await expect(page.getByRole('button', { name: 'Start admin walkthrough' })).toHaveCount(1);
      await expect(page.getByRole('link', { name: /View site/ })).toHaveCount(1);
    }
  });

  test('walkthrough can be restarted from the admin header', async ({ page }) => {
    await signIn(page);
    await markTourCompleteAndClose(page);

    await page.goto('/admin/help');
    await page.getByRole('button', { name: 'Start admin walkthrough' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What do you need to do?' })).toBeVisible();
  });
  test('mobile client can open navigation and restart the guide', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await markTourCompleteAndClose(page);

    await page.goto('/admin');
    await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
    await page.getByRole('button', { name: 'Open navigation' }).click();
    await expect(page.getByRole('navigation', { name: 'Admin' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Gallery albums' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Help & walkthrough' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Admin navigation' }).getByRole('button', { name: 'Close navigation' }).click();
    await expect(page.getByRole('dialog', { name: 'Admin navigation' })).toHaveCount(0);

    await expect(page.getByRole('button', { name: 'Start admin walkthrough' })).toBeVisible();
    await page.getByRole('button', { name: 'Start admin walkthrough' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What do you need to do?' })).toBeVisible();
  });

  test('meeting location has a direct editor and the right public destinations', async ({ page }) => {
    await signIn(page);
    await markTourCompleteAndClose(page);
    await expect(page.getByRole('link', { name: /Change monthly meeting location/ })).toBeVisible();
    await page.goto('/admin/meeting');
    await expect(page.getByRole('heading', { name: 'Monthly Meeting', level: 1 })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Venue' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Address' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Check homepage/ })).toHaveAttribute('href', '/');
    await expect(page.getByRole('link', { name: /Check About page/ })).toHaveAttribute('href', '/about');
    await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toBeDisabled();
    await page.getByRole('link', { name: 'View meeting change history' }).click();
    await expect(page).toHaveURL(/\/admin\/meeting#page-text-history$/);
    await expect(page.getByRole('heading', { name: 'Change history' })).toBeVisible();
  });

  test('monthly meeting venue changes persist and reach the public homepage and About page', async ({ page }) => {
    await signIn(page);
    await markTourCompleteAndClose(page);

    const original = await page.request.get('/api/site-content');
    expect(original.ok()).toBeTruthy();
    const existing = (await original.json()).values || {};
    const oldVenue = existing['shared.meeting.venue'] || 'Piccadilly';
    const newVenue = `E2E Verification Meeting Place ${Date.now()}`;

    try {
      await page.goto('/admin/meeting');
      await page.getByRole('textbox', { name: 'Venue' }).fill(newVenue);
      const save = page.getByRole('button', { name: 'Save draft', exact: true });
      await expect(save).toBeEnabled();
      await save.click();
      await expect(page.getByText('Draft saved.', { exact: false })).toBeVisible();
      expect((await (await page.request.get('/api/site-content')).json()).values['shared.meeting.venue']).toBe(oldVenue);
      await page.getByRole('button', { name: 'Preview draft' }).click();
      const preview = page.frameLocator('iframe[title="Private preview of Monthly Meeting"]');
      await expect(preview.getByText(newVenue, { exact: false }).first()).toBeVisible();
      await page.getByRole('button', { name: 'Publish draft' }).click();
      await expect(page.getByText('Monthly Meeting text published.', { exact: false })).toBeVisible();

      const current = await page.request.get('/api/site-content');
      expect((await current.json()).values['shared.meeting.venue']).toBe(newVenue);

      for (const path of ['/', '/about']) {
        await expect.poll(async () => {
          const response = await page.request.get(path);
          return response.ok() && (await response.text()).includes(newVenue);
        }).toBe(true);
      }
    } finally {
      const current = await page.request.get('/api/site-content');
      if (current.ok() && (await current.json()).values['shared.meeting.venue'] === newVenue) {
        const history = await page.request.get('/api/site-content?historyPage=meeting');
        const revision = (await history.json()).history.find((row: { afterValue: string }) => row.afterValue === newVenue);
        expect(revision).toBeTruthy();
        const restore = await page.request.post('/api/site-content', { data: { restoreRevisionId: revision.id } });
        expect(restore.ok()).toBeTruthy();
      }
      const stored = await page.request.get('/api/site-content?drafts=1');
      const draft = stored.ok() && (await stored.json()).drafts.find((row: { pageId: string }) => row.pageId === 'meeting');
      if (draft) {
        const discard = await page.request.post('/api/site-content', {
          data: { action: 'discardDraft', pageId: 'meeting', version: draft.version },
        });
        expect(discard.ok()).toBeTruthy();
      }
    }
  });

  test('public-facing admin controls explain their real website effects', async ({ page }) => {
    await signIn(page);
    await markTourCompleteAndClose(page);

    await page.goto('/admin/media');
    await expect(page.getByRole('heading', { name: 'Page Images' })).toBeVisible();
    await expect(page.getByText('Fallback does not mean broken.')).toBeVisible();
    await expect(page.getByRole('link', { name: /View affected page/ }).first()).toBeVisible();
    await expect(page.getByText('Fallback only').first()).toBeVisible();

    await page.goto('/admin/forms');
    await expect(page.getByRole('heading', { name: 'Messages', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Where Messages come from' })).toBeVisible();
    await expect(page.locator('strong').filter({ hasText: 'Website Contact Form' })).toBeVisible();
    await expect(page.locator('strong').filter({ hasText: 'Event Updates Form' })).toBeVisible();

    await page.goto('/admin/settings');
    await expect(page.getByRole('heading', { name: 'Public Site Settings' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Homepage Identity' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Public Contact Email' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Social Links' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Donation Methods' })).toBeVisible();
  });

  test('public settings reject unsafe or structurally invalid values', async ({ page }) => {
    await signIn(page);
    await markTourCompleteAndClose(page);

    const unsafeSocial = await page.request.post('/api/settings', {
      data: { social: { facebook: 'javascript:alert(1)' } },
    });
    expect(unsafeSocial.status()).toBe(400);
    await expect(unsafeSocial.json()).resolves.toMatchObject({
      error: expect.stringMatching(/http:\/\/ or https:\/\//i),
    });

    const oversizedMotto = await page.request.post('/api/settings', {
      data: { siteDescription: 'A'.repeat(81) },
    });
    expect(oversizedMotto.status()).toBe(400);
    await expect(oversizedMotto.json()).resolves.toMatchObject({
      error: expect.stringMatching(/1 and 80 characters/i),
    });
  });

  test('Page Text editor exposes public destinations without mixing dynamic content editors', async ({ page }) => {
    await signIn(page);
    await markTourCompleteAndClose(page);

    await page.goto('/admin/content');
    await expect(page.getByRole('heading', { name: 'Page Text' })).toBeVisible();
    await expect(page.getByText('Safe text only.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Homepage', exact: true })).toBeVisible();
    await expect(page.getByLabel('Which website page would you like to edit?')).toBeVisible();
    await page.getByLabel('Which website page would you like to edit?').selectOption('about');
    await expect(page.getByRole('heading', { name: 'About ASCA', exact: true })).toBeVisible();
    await page.getByLabel('Which website page would you like to edit?').selectOption('shared');
    await expect(page.getByRole('heading', { name: 'Shared Site Copy', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /View published page/ }).first()).toBeVisible();
    await expect(page.getByText(/dedicated tools for events, albums, horse profiles, members/i)).toBeVisible();
  });

  test('an officer can reopen a private draft, preview the actual page, publish, and restore', async ({ page, browser }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    const key = 'members.hero.subtitle';
    const titleKey = 'seo.members.title';
    const linkKey = 'members.final.eventsLink';
    const originalValues = (await (await page.request.get('/api/site-content')).json()).values;
    const original = originalValues[key];
    const originalTitle = originalValues[titleKey];
    const originalLink = originalValues[linkKey];
    const changed = `SyntheticHistory${Date.now()}${'X'.repeat(110)}`;
    const draftTitle = `Synthetic search title for members ${Date.now()}`;
    const draftLink = '/gallery?category=fixture-trails';
    try {
      await page.goto('/admin/content?page=members');
      await page.getByRole('textbox', { name: /^Subtitle\b/ }).first().fill(changed);
      await page.getByRole('textbox', { name: /^Search title\b/ }).fill(draftTitle);
      await page.getByRole('textbox', { name: /^Events button destination\b/ }).fill(draftLink);
      await page.getByRole('button', { name: 'Save draft', exact: true }).click();
      await expect(page.getByText('Draft saved.', { exact: false })).toBeVisible();
      await page.reload();
      await expect(page.getByRole('textbox', { name: /^Subtitle\b/ }).first()).toHaveValue(changed);
      expect(await (await page.request.get('/members')).text()).not.toContain(changed);
      expect(await (await page.request.get('/members')).text()).not.toContain(draftTitle);
      expect(await (await page.request.get('/members')).text()).not.toContain(`href="${draftLink}"`);
      await page.route('**/cms-preview/**', (route) => route.fulfill({ status: 503, body: 'Preview unavailable' }));
      await page.getByRole('button', { name: 'Preview draft' }).click();
      await expect(page.getByText('Preview could not load.', { exact: false })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Publish draft' })).toBeDisabled();
      await page.getByRole('button', { name: 'Close preview' }).click();
      await page.unroute('**/cms-preview/**');
      await page.getByRole('button', { name: 'Preview draft' }).click();
      const frame = page.frameLocator('iframe[title="Private preview of Meet ASCA"]');
      await expect(frame.getByRole('heading', { name: 'Meet Our Members', level: 1 })).toBeVisible();
      await expect(frame.getByText(changed, { exact: true })).toBeVisible();
      await expect(frame.getByRole('main').getByRole('link', { name: 'Event Calendar', exact: true })).toHaveAttribute('href', draftLink);
      const src = await page.locator('iframe[title="Private preview of Meet ASCA"]').getAttribute('src');
      const guest = await browser.newContext();
      try {
        const previewUrl = new URL(src!, page.url()).href;
        const signedOut = await guest.request.get(previewUrl);
        expect(await signedOut.text()).not.toContain(changed);
        const signedIn = await page.request.get(previewUrl);
        expect(signedIn.headers()['cache-control']).toContain('no-store');
        expect(await signedIn.text()).toContain(`<title>${draftTitle}</title>`);
      } finally {
        await guest.close();
      }
      await page.getByRole('button', { name: 'Publish draft' }).click();
      await expect(page.getByText('Meet ASCA text published.', { exact: false })).toBeVisible();
      await expect.poll(async () => {
        const html = await (await page.request.get('/members')).text();
        return html.includes(changed) && html.includes(`<title>${draftTitle}</title>`) && html.includes(`href="${draftLink}"`);
      }).toBe(true);

      const entry = page.locator('li').filter({ hasText: changed });
      await expect(entry).toHaveCount(1);
      await expect(entry.getByText('Previous:', { exact: false })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
      const entryId = Number(await entry.getAttribute('data-history-id'));
      page.once('dialog', (dialog) => dialog.accept());
      await entry.getByRole('button', { name: 'Restore previous text' }).click();
      await expect(page.getByText('Previous text restored.', { exact: false })).toBeVisible();
      await expect(page.getByRole('textbox', { name: /^Subtitle\b/ }).first()).toHaveValue(original);
      await expect.poll(async () => {
        const html = await (await page.request.get('/members')).text();
        return html.includes(original) && !html.includes(changed);
      }).toBe(true);
      const history = await page.request.get('/api/site-content?historyPage=members');
      expect((await history.json()).history.some((item: { restoredFrom: number | null }) => item.restoredFrom === entryId)).toBeTruthy();
    } finally {
      const current = await page.request.get('/api/site-content');
      const values = current.ok() ? (await current.json()).values : {};
      const updates = Object.fromEntries([
        [key, changed, original], [titleKey, draftTitle, originalTitle], [linkKey, draftLink, originalLink],
      ].filter(([field, proposed]) => values[field] === proposed).map(([field, , previous]) => [field, previous]));
      if (Object.keys(updates).length) {
        const restored = await page.request.post('/api/site-content', {
          data: { updates, expectedValues: Object.fromEntries(Object.keys(updates).map((field) => [field, values[field]])) },
        });
        expect(restored.ok()).toBeTruthy();
      }
      const stored = await page.request.get('/api/site-content?drafts=1');
      const draft = stored.ok() ? (await stored.json()).drafts.find((item: { pageId: string }) => item.pageId === 'members') : null;
      if (draft) {
        const discarded = await page.request.post('/api/site-content', {
          data: { action: 'discardDraft', pageId: 'members', version: draft.version },
        });
        expect(discarded.ok()).toBeTruthy();
      }
    }
  });

  test('shared copy changes reach the mobile menu and footer only after publish', async ({ page, browser }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await markTourCompleteAndClose(page);
    const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const headerLabel = 'Our Club Story';
    const footerLabel = 'Learn about our club';
    const edits = { 'shared.header.nav.about': headerLabel, 'shared.footer.nav.about': footerLabel };
    try {
      await page.goto('/admin/content?page=shared');
      await page.getByRole('textbox', { name: /^Header link to About/ }).fill(headerLabel);
      await page.getByRole('textbox', { name: /^Footer link to About/ }).fill(footerLabel);
      await page.getByRole('button', { name: 'Save draft', exact: true }).click();
      await expect(page.getByText('Draft saved.', { exact: false })).toBeVisible();

      await guest.goto('/');
      await guest.getByRole('button', { name: 'Open menu' }).click();
      await expect(guest.locator('#mobile-menu').getByRole('link', { name: 'About', exact: true })).toHaveAttribute('href', '/about');
      await expect(guest.locator('footer').getByRole('link', { name: 'About', exact: true })).toHaveAttribute('href', '/about');

      await page.getByRole('button', { name: 'Preview draft' }).click();
      const frame = page.frameLocator('iframe[title="Private preview of Shared Site Copy"]');
      await expect(frame.locator('#mobile-menu').getByRole('link', { name: headerLabel })).toHaveAttribute('href', '/about');
      await expect(frame.locator('footer').getByRole('link', { name: footerLabel })).toHaveAttribute('href', '/about');

      await page.getByRole('button', { name: 'Publish draft' }).click();
      await expect(page.getByText('Shared Site Copy text published.', { exact: false })).toBeVisible();
      await guest.reload();
      await guest.getByRole('button', { name: 'Open menu' }).click();
      await expect(guest.locator('#mobile-menu').getByRole('link', { name: headerLabel })).toHaveAttribute('href', '/about');
      await expect(guest.locator('footer').getByRole('link', { name: footerLabel })).toHaveAttribute('href', '/about');
    } finally {
      try {
        const current = await page.request.get('/api/site-content');
        const values = current.ok() ? (await current.json()).values : {};
        const history = await page.request.get('/api/site-content?historyPage=shared');
        const revisions = history.ok() ? (await history.json()).history : [];
        for (const [fieldKey, copy] of Object.entries(edits)) {
          if (values[fieldKey] === copy) {
            const row = revisions.find((item: { fieldKey: string; afterValue: string }) =>
              item.fieldKey === fieldKey && item.afterValue === copy);
            expect(row).toBeTruthy();
            expect((await page.request.post('/api/site-content', { data: { restoreRevisionId: row.id } })).ok()).toBeTruthy();
          }
        }
        const stored = await page.request.get('/api/site-content?drafts=1');
        const draft = stored.ok() && (await stored.json()).drafts.find((item: { pageId: string }) => item.pageId === 'shared');
        if (draft) {
          const response = await page.request.post('/api/site-content', {
            data: { action: 'discardDraft', pageId: 'shared', version: draft.version },
          });
          expect(response.ok()).toBeTruthy();
        }
      } finally {
        await guest.close();
      }
    }
  });

  test('viewer signs in to read-only Page Text with write and other admin access denied', async ({ page }) => {
    await page.goto('/admin/login');
    await page.getByLabel('Email', { exact: true }).fill('e2e-viewer@example.com');
    await page.getByLabel('Password', { exact: true }).fill(['E2E', 'Viewer', 'Only', '2026'].join('-'));
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/content$/);
    await expect(page.getByRole('heading', { name: 'Page Text', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft', exact: true })).toBeDisabled();
    expect((await page.request.get('/api/site-content?drafts=1')).status()).toBe(403);
    expect((await page.request.post('/api/site-content', { data: { action: 'saveDraft' } })).status()).toBe(403);
    await page.goto('/admin/events');
    await expect(page).toHaveURL(/\/unauthorized$/);
  });

  test('stale Page Text saves preserve newer public text and keep the losing edit available', async ({ page, browser }) => {
    const other = await browser.newPage();
    const titleKey = 'about.hero.title';
    let originalTitle = '';
    const publishedTitle = 'E2E Verified ASCA Heading';
    const staleTitle = 'E2E Stale Heading';

    async function openAboutEditor(editor: Page) {
      await signIn(editor);
      await editor.goto('/admin/content');
      await editor.getByLabel('Which website page would you like to edit?').selectOption('about');
      return editor.getByRole('textbox', { name: /^Title\b/ }).first();
    }

    try {
      const firstTitle = await openAboutEditor(page);
      const secondTitle = await openAboutEditor(other);
      originalTitle = await firstTitle.inputValue();
      await expect(secondTitle).toHaveValue(originalTitle);

      await firstTitle.fill(publishedTitle);
      await page.getByRole('button', { name: 'Save draft', exact: true }).click();
      await expect(page.getByText('Draft saved.', { exact: false })).toBeVisible();
      await page.getByRole('button', { name: 'Preview draft' }).click();
      await page.getByRole('button', { name: 'Publish draft' }).click();
      await expect(page.getByText('About ASCA text published.', { exact: false })).toBeVisible();
      await secondTitle.fill(staleTitle);
      const rejection = other.waitForResponse((response) => response.url().endsWith('/api/site-content') && response.request().method() === 'POST');
      await other.getByRole('button', { name: 'Save draft', exact: true }).click();
      expect((await rejection).status()).toBe(409);
      await expect(other.getByText('Someone changed this text', { exact: false })).toBeVisible();
      await expect(secondTitle).toHaveValue(staleTitle);

      await page.goto('/about');
      await expect(page.getByRole('heading', { level: 1, name: publishedTitle })).toBeVisible();
      other.once('dialog', (dialog) => dialog.accept());
      await other.getByRole('button', { name: 'Reload latest text' }).click();
      await expect(secondTitle).toHaveValue(publishedTitle);
    } finally {
      try {
        const current = await page.request.get('/api/site-content');
        if (current.ok() && (await current.json()).values[titleKey] === publishedTitle) {
          const restored = await page.request.post('/api/site-content', {
            data: {
              updates: { [titleKey]: originalTitle },
              expectedValues: { [titleKey]: publishedTitle },
            },
          });
          expect(restored.ok()).toBeTruthy();
          await page.goto('/about');
          await expect(page.getByRole('heading', { level: 1, name: originalTitle })).toBeVisible();
        }
      } finally {
        await other.close();
      }
    }
  });

  test('album inventory reconciles public visibility, separate legacy media, and search', async ({ page }) => {
    await signIn(page);
    await markTourCompleteAndClose(page);
    await page.goto('/admin/albums');

    await expect(page.getByRole('heading', { name: 'Gallery albums' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Public site visibility' })).toBeVisible();
    await expect(page.getByText('E2E Trail Ride')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Live — view album' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Review older gallery photos' })).toHaveAttribute('href', '/admin/gallery');
    await expect(page.getByRole('option', { name: 'Every album (including trash)' })).toHaveCount(1);

    await page.getByRole('searchbox', { name: 'Search album title, category, or slug' }).fill('not-an-existing-album-2026');
    await expect(page.getByText('0 matching record(s)')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'No albums match this filter' })).toBeVisible();

    await page.getByRole('searchbox', { name: 'Search album title, category, or slug' }).fill('E2E Trail Ride');
    await expect(page.getByText('1 matching record(s)')).toBeVisible();
    await expect(page.getByText('E2E Trail Ride')).toBeVisible();
  });




  test('horse profile visibility shows the deployment rollout state rather than claiming publication', async ({ page }) => {
    await signIn(page);
    const response = await page.request.get('/api/gallery/horses?page=1&pageSize=1');
    expect(response.ok()).toBeTruthy();
    const enabled = response.headers()['x-horses-public-enabled'];
    expect(['true', 'false']).toContain(enabled);

    await page.goto('/admin/horses');
    if (enabled === 'true') {
      await expect(page.getByRole('status').filter({ hasText: 'Public horse pages are enabled.' })).toBeVisible();
    } else {
      await expect(page.getByRole('status').filter({ hasText: 'Public horse pages are currently disabled' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'View public ↗' })).toHaveCount(0);
    }

    await page.goto('/admin/horses/new');
    await expect(page.getByRole('heading', { name: 'Create horse profile' })).toBeVisible();
  });

  test('horse load failure blocks editing to prevent overwriting an unloaded record', async ({ page }) => {
    await signIn(page);
    await page.route('**/api/gallery/horses?id=987654321', async (route) => {
      await route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Unavailable"}' });
    });
    await page.goto('/admin/horses/987654321');
    await expect(page.getByRole('heading', { name: 'Horse profile unavailable' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try loading again' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
  });


});
