import assert from 'node:assert/strict';
import { readFileSync, globSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));
const copyAttributes = new Set(['alt', 'title', 'label', 'heading', 'description', 'placeholder', 'aria-label']);

function literalCopy(source, file = 'example.tsx') {
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const copy = [];
  const remember = (text) => {
    const value = text.replace(/\s+/g, ' ').trim();
    if (/[\p{L}]/u.test(value)) copy.push(value);
  };

  function readExpression(expression) {
    if (ts.isStringLiteralLike(expression)) {
      remember(expression.text);
    } else if (ts.isConditionalExpression(expression)) {
      readExpression(expression.whenTrue);
      readExpression(expression.whenFalse);
    } else if (ts.isParenthesizedExpression(expression)) {
      readExpression(expression.expression);
    }
  }

  function visit(node) {
    if (ts.isJsxText(node)) remember(node.getText(syntax));
    if (ts.isJsxAttribute(node) && copyAttributes.has(node.name.getText(syntax))) {
      if (node.initializer && ts.isStringLiteral(node.initializer)) remember(node.initializer.text);
      if (node.initializer && ts.isJsxExpression(node.initializer) && node.initializer.expression) {
        readExpression(node.initializer.expression);
      }
    }
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent) && node.expression) {
      readExpression(node.expression);
    }
    ts.forEachChild(node, visit);
  }

  visit(syntax);
  return copy;
}

// These existing literals cover fixed navigation, accessibility, provider credit,
// unavailable-state messages, and form controls. Keep the list exact so new
// club-authored wording is added to the registry and rendered from published copy.
const existing = {
  'app/not-found.tsx': [
    'ASCA Logo', 'Page Not Found',
    'The trail you&apos;re looking for doesn&apos;t exist. Let&apos;s get you back on track.',
    'Back to Home', 'Get Involved',
  ],
  'app/gallery/[slug]/AlbumDetailClient.tsx': [
    '← Back to Gallery', 'Related event', 'View event calendar →', 'Featured photos',
    'Show all photos', 'No images are available in this album yet.', 'More albums',
    'photo', 'photos', 'All photos', 'Photos',
    'Attend a meeting', 'Get involved', 'Support ASCA',
  ],
  'app/horses/[slug]/HorseDetailClient.tsx': [
    '← Back to Our Horses', 'Meet the Horses', 'Featured photos', 'Show all photos',
    'All photos', 'Open primary image', 'No additional photos for this horse.',
  ],
  'components/ContactForm.tsx': [
    'Website', 'First Name', 'Last Name', 'Email', 'Subject', 'Message',
    'Thank you! We will be in touch soon.', 'Something went wrong. Please try again or email',
    'Sending…', 'Send Message',
  ],
  'components/Footer.tsx': ['Built by', 'Cod3 Black Agency'],
  'components/MeetingCallout.tsx': ['We meet on the', 'at', 'at'],
  'components/PublicHeader.tsx': ['Primary', 'Close menu', 'Open menu'],
  'components/SocialLinks.tsx': [
    'ASCA on Facebook (opens in a new tab)', 'ASCA on Instagram (opens in a new tab)',
    'ASCA on TikTok (opens in a new tab)', 'TikTok coming soon',
  ],
  'components/public-pages/About.tsx': ['We meet on the', 'at', 'at'],
  'components/public-pages/Gallery.tsx': ['View all →', 'photos', 'photos', 'All'],
  'components/public-pages/GetInvolved.tsx': ['ASCA Membership Application'],
  'components/public-pages/WhereToFindUs.tsx': ['Loading events…'],
};

test('public page and shared component JSX copy uses the content registry', () => {
  const files = new Set([
    ...globSync('app/**/*.tsx', { cwd: root }).filter((file) => !/^app\/(admin|cms-preview|unauthorized|api)\//.test(file)),
    ...globSync('components/public-pages/**/*.tsx', { cwd: root }),
    ...Object.keys(existing),
    'components/ConnectLearnGiveCards.tsx',
    'components/Header.tsx',
    'components/OfficerList.tsx',
  ]);
  const findings = [];
  for (const file of files) {
    const allowed = [...(existing[file] ?? [])];
    for (const value of literalCopy(readFileSync(join(root, file), 'utf8'), file)) {
      const index = allowed.indexOf(value);
      if (index === -1) findings.push(`${file}: ${value}`);
      else allowed.splice(index, 1);
    }
  }
  assert.deepEqual(findings, [], 'Move new public copy into lib/content/site-content.ts or classify a fixed interface label.');
});

test('public copy gate detects new JSX text, labels and conditional copy', () => {
  assert.deepEqual(literalCopy(
    '<section aria-label="New label"><h2>New club heading</h2>{flag ? "New invitation" : siteText(copy, "club.invitation")}</section>'
  ), ['New label', 'New club heading', 'New invitation']);
});
