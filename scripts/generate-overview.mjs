import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || 'dbqui1706';
const TOKEN = process.env.GITHUB_TOKEN || '';

const HEADERS = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'qui-dang-profile-metrics',
  ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
};

async function fetchJson(url) {
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} for ${url}`);
  }
  return res.json();
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderOverviewSvg(stats, mode) {
  const isDark = mode === 'dark';
  const bg = isDark ? '#111216' : '#fbfbfd';
  const cardBg = isDark ? '#17191e' : '#ffffff';
  const border = isDark ? '#27272a' : '#e4e4e7';
  const ink = isDark ? '#f5f5f7' : '#050505';
  const muted = isDark ? '#a1a1aa' : '#626262';
  const subtle = isDark ? '#71717a' : '#71717a';
  const barTrack = isDark ? '#27272a' : '#e4e4e7';

  const palette = isDark
    ? ['#f5f5f7', '#d4d4d8', '#a1a1aa', '#71717a', '#52525b', '#3f3f46']
    : ['#050505', '#3f3f46', '#626262', '#858585', '#a1a1aa', '#d4d4d8'];

  const totalBarWidth = 1096;
  let cursorX = 52;
  const barSegments = stats.topLanguages
    .map((lang, idx) => {
      const w = Math.max(4, Math.round((lang.pct / 100) * totalBarWidth));
      const actualW = idx === stats.topLanguages.length - 1 ? Math.max(4, 52 + totalBarWidth - cursorX) : w;
      const seg = `<rect x="${cursorX}" y="196" width="${actualW}" height="12" fill="${palette[idx % palette.length]}" />`;
      cursorX += actualW;
      return seg;
    })
    .join('\n      ');

  const legendItems = stats.topLanguages
    .map((lang, idx) => {
      const colX = 52 + idx * 184;
      const color = palette[idx % palette.length];
      return `
      <circle cx="${colX + 5}" cy="236" r="4.5" fill="${color}" />
      <text x="${colX + 16}" y="240" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="12.5" font-weight="600" fill="${ink}">${escapeXml(lang.name)}</text>
      <text x="${colX + 16}" y="257" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11" fill="${muted}">${lang.pct.toFixed(1)}%</text>`;
    })
    .join('');

  const metricsCells = [
    { label: 'PUBLIC REPOS', value: String(stats.publicRepos) },
    { label: 'ORIGINAL BUILDS', value: String(stats.originalRepos) },
    { label: 'ACTIVE LANGUAGES', value: String(stats.languageCount) },
    { label: 'PRIMARY STACK', value: stats.topLanguages[0]?.name || 'Python' },
  ];

  const cellsSvg = metricsCells
    .map((cell, idx) => {
      const x = 52 + idx * 278;
      return `
    <rect x="${x}" y="76" width="262" height="78" rx="12" fill="${cardBg}" stroke="${border}" stroke-width="1" />
    <text x="${x + 18}" y="102" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="10.5" font-weight="600" letter-spacing="0.12em" fill="${subtle}">${cell.label}</text>
    <text x="${x + 18}" y="136" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="26" font-weight="800" letter-spacing="-0.03em" fill="${ink}">${escapeXml(cell.value)}</text>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 284" width="1200" height="284" role="img" aria-label="GitHub Overview and Most Used Languages">
  <defs>
    <clipPath id="barClip-${mode}">
      <rect x="52" y="196" width="${totalBarWidth}" height="12" rx="6" />
    </clipPath>
  </defs>

  <rect x="1" y="1" width="1198" height="282" rx="16" fill="${bg}" stroke="${border}" stroke-width="1.5" />

  <!-- Header -->
  <text x="52" y="44" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="12" font-weight="700" letter-spacing="0.14em" fill="${ink}">GITHUB OVERVIEW &amp; LANGUAGE DISTRIBUTION</text>
  <text x="1148" y="44" text-anchor="end" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11" fill="${subtle}">@${escapeXml(USERNAME)} · UPDATED ${escapeXml(stats.updatedDate)}</text>
  <line x1="52" y1="58" x2="1148" y2="58" stroke="${border}" stroke-width="1" />

  <!-- 4 Summary Tiles -->
  ${cellsSvg}

  <!-- Language Distribution Label -->
  <text x="52" y="182" font-family="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace" font-size="11" font-weight="600" letter-spacing="0.12em" fill="${muted}">MOST USED LANGUAGES (ORIGINAL PUBLIC REPOSITORIES)</text>

  <!-- Monochrome Stacked Bar -->
  <rect x="52" y="196" width="${totalBarWidth}" height="12" rx="6" fill="${barTrack}" />
  <g clip-path="url(#barClip-${mode})">
      ${barSegments}
  </g>

  <!-- Language Legend -->
  <g>${legendItems}
  </g>
</svg>
`;
}

async function main() {
  const user = await fetchJson(`https://api.github.com/users/${USERNAME}`);
  const repos = await fetchJson(`https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner&sort=updated`);

  const originalRepos = repos.filter((r) => !r.fork && !r.archived);
  const langBytes = new Map();

  for (const repo of originalRepos) {
    if (!repo.languages_url) continue;
    try {
      const langs = await fetchJson(repo.languages_url);
      for (const [name, bytes] of Object.entries(langs)) {
        langBytes.set(name, (langBytes.get(name) || 0) + Number(bytes));
      }
    } catch {
      // Skip single repo language failure gracefully
    }
  }

  const totalBytes = Array.from(langBytes.values()).reduce((sum, b) => sum + b, 0) || 1;
  const sorted = Array.from(langBytes.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, bytes]) => ({
      name,
      bytes,
      pct: (bytes / totalBytes) * 100,
    }));

  // Normalize top-6 percentages cleanly so stacked bar fills 100% visually while showing true proportions
  const topSum = sorted.reduce((acc, item) => acc + item.pct, 0) || 100;
  const topLanguages = sorted.map((item) => ({
    ...item,
    pct: (item.pct / topSum) * 100,
  }));

  const stats = {
    publicRepos: user.public_repos ?? repos.length,
    originalRepos: originalRepos.length,
    languageCount: langBytes.size,
    topLanguages,
    updatedDate: new Date().toISOString().slice(0, 10),
  };

  mkdirSync(resolve('assets'), { recursive: true });
  writeFileSync(resolve('assets/metrics-overview-light.svg'), renderOverviewSvg(stats, 'light'), 'utf8');
  writeFileSync(resolve('assets/metrics-overview-dark.svg'), renderOverviewSvg(stats, 'dark'), 'utf8');

  console.log('Generated overview metrics:', JSON.stringify({
    publicRepos: stats.publicRepos,
    originalRepos: stats.originalRepos,
    languages: stats.topLanguages.map((l) => `${l.name}:${l.pct.toFixed(1)}%`),
  }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
