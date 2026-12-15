/**
 * Centralized ASCA site content.
 * Update club-wide facts, links, and contact details here.
 */

export const MEETING = {
  cadence: '1st Wednesday of each month',
  time: '7:00pm',
  venue: 'Piccadilly',
  address: '2449 Godby Road, College Park, GA 30349',
  /** Short single-line summary used in callouts. */
  summary:
    'We meet on the 1st Wednesday of each month at 7pm at Piccadilly, 2449 Godby Road, College Park GA 30349.',
};

export const MEMBERSHIP_APPLICATION_URL =
  'https://form.jotform.com/261865998664077';

export const SOCIAL_LINKS = {
  facebook: 'https://www.facebook.com/TheRealASCA',
  instagram: 'https://www.instagram.com/therealasca/',
  /** TikTok page — confirmed 2026-07-24. */
  tiktok: 'https://www.tiktok.com/@asca_2020',
  tiktokComingSoon: false,
};

export const CONTACT_EMAILS = {
  primary: 'info@atlantasaddleclub.com',
  secondary: 'therealasca@gmail.com',
};

export const DONATION_METHODS = [
  { label: 'Cash App', handle: '$therealasca1' },
  { label: 'Zelle', handle: 'therealasca@gmail.com' },
];

/** Primary navigation destinations and default labels. */
export const NAV_LINKS = [
  { id: 'about', href: '/about', label: 'About' },
  { id: 'members', href: '/members', label: 'Meet ASCA' },
  { id: 'involved', href: '/get-involved', label: 'Get Involved' },
  { id: 'calendar', href: '/where-to-find-us', label: 'Event Calendar' },
  { id: 'gallery', href: '/gallery', label: 'Gallery' },
  { id: 'horses', href: '/horses', label: 'Our Horses' },
  { id: 'support', href: '/support-asca', label: 'Support ASCA' },
];

/** Footer navigation per client request. */
export const FOOTER_LINKS = [
  { id: 'home', href: '/', label: 'Home' },
  { id: 'about', href: '/about', label: 'About' },
  { id: 'members', href: '/members', label: 'Meet ASCA' },
  { id: 'involved', href: '/get-involved', label: 'Get Involved' },
  { id: 'calendar', href: '/where-to-find-us', label: 'Event Calendar' },
  { id: 'gallery', href: '/gallery', label: 'Club Activity / Photo Gallery' },
  { id: 'support', href: '/support-asca', label: 'Support ASCA' },
  { id: 'share', href: '/share', label: 'Share ASCA' },
  { id: 'contact', href: '/#contact', label: 'Contact' },
];
