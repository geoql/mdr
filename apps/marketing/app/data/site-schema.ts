const BASE = 'https://mdr.geoql.in';

export const siteJsonLd = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': `${BASE}/#organization`,
      name: 'geoql',
      alternateName: 'MDR',
      url: BASE,
      logo: `${BASE}/og-home.png`,
      description:
        'geoql builds open-source developer tooling. MDR is a hard fork of ascorbic/macrodata that gives your coding agent and your browser one shared memory, stored on your computer.',
      foundingDate: '2026',
      founder: { '@id': `${BASE}/#author` },
      sameAs: [
        'https://github.com/geoql/mdr',
        'https://jsr.io/@geoql/mdr',
        'https://www.npmjs.com/package/@geoql/mdr',
      ],
    },
    {
      '@type': 'Person',
      '@id': `${BASE}/#author`,
      name: 'Vinayak Kulkarni',
      url: 'https://vinayakkulkarni.dev',
      jobTitle: 'Open-source author',
      description:
        'Open-source author building developer tooling for the AI coding-agent ecosystem.',
      knowsAbout: [
        'OpenCode',
        'Claude Code',
        'AI coding agents',
        'Persistent memory',
        'MCP',
        'Cloudflare Workers',
      ],
      sameAs: [
        'https://github.com/vinayakkulkarni',
        'https://x.com/vinayakkulkarni',
        'https://github.com/sponsors/vinayakkulkarni',
      ],
    },
    {
      '@type': 'WebSite',
      '@id': `${BASE}/#website`,
      url: BASE,
      name: 'MDR',
      description:
        'Your coding agent and your browser share one memory, stored on your computer. A searchable journal, notes on people and projects, search across past sessions, and scheduled reminders for OpenCode, Claude Code and the Aside browser. MIT.',
      publisher: { '@id': `${BASE}/#organization` },
      inLanguage: 'en-US',
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${BASE}/#software`,
      name: '@geoql/mdr',
      alternateName: 'MDR',
      url: BASE,
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'macOS, Linux',
      description:
        'A hard fork of ascorbic/macrodata by Matt Kane. Persistent, self-maintaining memory and autonomous scheduling for OpenCode and Claude Code, shared with the Aside browser and other MCP clients.',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      author: { '@id': `${BASE}/#author` },
      publisher: { '@id': `${BASE}/#organization` },
      isBasedOn: 'https://github.com/ascorbic/macrodata',
    },
  ],
};
