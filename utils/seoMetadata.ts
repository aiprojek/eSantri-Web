export const CANONICAL_ORIGIN = 'https://esantriweb.aiprojek01.my.id';

export const APP_SEO = {
  title: 'eSantri Web — Sistem Manajemen Pondok Pesantren Modern',
  description:
    "Kelola data santri, PSB online, mutaba'ah tahfizh, absensi, rapor digital, dan keuangan SPP pondok pesantren secara offline-first.",
  url: `${CANONICAL_ORIGIN}/`,
  robots: 'index, follow',
};

export const LANDING_SEO = {
  title: 'eSantri Web — Sistem Manajemen Pondok Pesantren Gratis',
  description:
    'Aplikasi manajemen pondok pesantren gratis, offline-first, dan open source. Kelola santri, PSB online, tahfizh, rapor digital, SPP, asrama & cloud sync.',
  url: `${CANONICAL_ORIGIN}/landing`,
  robots: 'index, follow',
};

export const PORTAL_SEO = {
  title: 'Portal eSantri Web',
  description: 'Akses portal wali santri dan pendaftaran santri baru (PSB) eSantri Web.',
  url: `${CANONICAL_ORIGIN}/`,
  robots: 'noindex, nofollow',
};

export interface SeoFaqItem {
  q: string;
  a: string;
}

function upsertMetaTag(attrName: 'name' | 'property', attrValue: string, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(`meta[${attrName}="${attrValue}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonicalLink(href: string): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

export function applyRouteSeo(
  mode: 'app' | 'landing' | 'portal',
  faqs?: SeoFaqItem[]
): void {
  if (typeof document === 'undefined') return;

  const config = mode === 'landing' ? LANDING_SEO : mode === 'portal' ? PORTAL_SEO : APP_SEO;

  document.title = config.title;
  upsertMetaTag('name', 'description', config.description);
  upsertMetaTag('name', 'robots', config.robots);
  upsertCanonicalLink(config.url);

  upsertMetaTag('property', 'og:url', config.url);
  upsertMetaTag('property', 'og:title', config.title);
  upsertMetaTag('property', 'og:description', config.description);

  upsertMetaTag('name', 'twitter:title', config.title);
  upsertMetaTag('name', 'twitter:description', config.description);

  const existingFaqScript = document.head.querySelector('script[data-esantri-faq-schema="true"]');
  if (mode === 'landing' && faqs && faqs.length > 0) {
    const schemaPayload = {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqs.map((faq) => ({
        '@type': 'Question',
        name: faq.q,
        acceptedAnswer: {
          '@type': 'Answer',
          text: faq.a,
        },
      })),
    };
    const scriptEl =
      (existingFaqScript as HTMLScriptElement | null) || document.createElement('script');
    scriptEl.type = 'application/ld+json';
    scriptEl.setAttribute('data-esantri-faq-schema', 'true');
    scriptEl.textContent = JSON.stringify(schemaPayload);
    if (!existingFaqScript) {
      document.head.appendChild(scriptEl);
    }
  } else if (existingFaqScript) {
    existingFaqScript.remove();
  }
}
