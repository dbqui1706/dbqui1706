import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const USERNAME = process.env.GITHUB_USERNAME || 'dbqui1706';
const DISPLAY_NAME = process.env.GITHUB_DISPLAY_NAME || 'Qui Dang';
const TOKEN = process.env.GITHUB_TOKEN || '';

const HEADERS = {
  Accept: 'application/vnd.github+json',
  'Content-Type': 'application/json',
  'User-Agent': 'qui-dang-github-stats',
  ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
};

const LANG_COLORS = {
  Python: '#3572A5',
  Java: '#b07219',
  Go: '#00ADD8',
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  HTML: '#e34c26',
  CSS: '#663399',
  'Jupyter Notebook': '#DA5B0B',
  PowerShell: '#012456',
  Shell: '#89e051',
  Dockerfile: '#384d54',
  SQL: '#e38c00',
};

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function exponentialCdf(x) {
  return 1 - Math.pow(2, -x);
}

function logNormalCdf(x) {
  return x / (1 + x);
}

/**
 * Matches github-readme-stats rank calculation formula cleanly.
 */
function calculateRank({ commits, prs, issues, stars, followers }) {
  const COMMITS_MEDIAN = 250;
  const PRS_MEDIAN = 50;
  const ISSUES_MEDIAN = 25;
  const STARS_MEDIAN = 50;
  const FOLLOWERS_MEDIAN = 10;

  const COMMITS_WEIGHT = 2;
  const PRS_WEIGHT = 3;
  const ISSUES_WEIGHT = 1;
  const STARS_WEIGHT = 4;
  const FOLLOWERS_WEIGHT = 1;

  const TOTAL_WEIGHT =
    COMMITS_WEIGHT + PRS_WEIGHT + ISSUES_WEIGHT + STARS_WEIGHT + FOLLOWERS_WEIGHT;

  const rank =
    1 -
    (COMMITS_WEIGHT * exponentialCdf(commits / COMMITS_MEDIAN) +
      PRS_WEIGHT * exponentialCdf(prs / PRS_MEDIAN) +
      ISSUES_WEIGHT * exponentialCdf(issues / ISSUES_MEDIAN) +
      STARS_WEIGHT * logNormalCdf(stars / STARS_MEDIAN) +
      FOLLOWERS_WEIGHT * logNormalCdf(followers / FOLLOWERS_MEDIAN)) /
      TOTAL_WEIGHT;

  const percentile = Math.max(0, Math.min(100, rank * 100));
  const thresholds = [
    { max: 1, level: 'S' },
    { max: 12.5, level: 'A+' },
    { max: 25, level: 'A' },
    { max: 37.5, level: 'A-' },
    { max: 50, level: 'B+' },
    { max: 62.5, level: 'B' },
    { max: 75, level: 'B-' },
    { max: 87.5, level: 'C+' },
    { max: 100, level: 'C' },
  ];
  const level = thresholds.find((t) => percentile <= t.max)?.level || 'B';
  return { level, percentile };
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, { headers: HEADERS, ...options });
  if (!res.ok) {
    throw new Error(`GitHub API ${res.status} for ${url}`);
  }
  return res.json();
}

async function fetchStatsData() {
  const query = `
    query ($login: String!) {
      user(login: $login) {
        followers { totalCount }
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
        }
        pullRequests(first: 1) { totalCount }
        issues(first: 1) { totalCount }
        repositoriesContributedTo(first: 1, contributionTypes: [COMMIT, ISSUE, PULL_REQUEST, REPOSITORY]) {
          totalCount
        }
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false) {
          nodes {
            stargazerCount
          }
        }
      }
    }
  `;

  let stars = 0;
  let commits = 0;
  let prs = 0;
  let issues = 0;
  let contributedTo = 0;
  let followers = 0;

  if (TOKEN) {
    const gql = await fetchJson('https://api.github.com/graphql', {
      method: 'POST',
      body: JSON.stringify({ query, variables: { login: USERNAME } }),
    });
    const u = gql.data?.user;
    if (u) {
      followers = u.followers?.totalCount || 0;
      commits =
        (u.contributionsCollection?.totalCommitContributions || 0) +
        (u.contributionsCollection?.restrictedContributionsCount || 0);
      prs = u.pullRequests?.totalCount || 0;
      issues = u.issues?.totalCount || 0;
      contributedTo = u.repositoriesContributedTo?.totalCount || 0;
      stars = (u.repositories?.nodes || []).reduce((sum, r) => sum + (r.stargazerCount || 0), 0);
    }
  }

  // Aggregate real language bytes across all public non-fork repos
  const repos = await fetchJson(
    `https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner&sort=updated`
  );
  const originalRepos = repos.filter((r) => !r.fork && !r.archived);

  if (!TOKEN) {
    stars = originalRepos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0);
  }

  const langBytes = new Map();
  for (const repo of originalRepos) {
    if (!repo.languages_url) continue;
    try {
      const langs = await fetchJson(repo.languages_url);
      for (const [name, bytes] of Object.entries(langs)) {
        langBytes.set(name, (langBytes.get(name) || 0) + Number(bytes));
      }
    } catch {
      // Skip individual repo failure gracefully
    }
  }

  const totalBytes = Array.from(langBytes.values()).reduce((s, b) => s + b, 0) || 1;
  const topSix = Array.from(langBytes.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, bytes]) => ({
      name,
      bytes,
      pct: (bytes / totalBytes) * 100,
    }));

  const topSixSum = topSix.reduce((s, l) => s + l.pct, 0) || 100;
  const languages = topSix.map((l) => ({
    name: l.name,
    pct: (l.pct / topSixSum) * 100,
    color: LANG_COLORS[l.name] || '#71717a',
  }));

  const rank = calculateRank({ commits, prs, issues, stars, followers });

  return {
    stars,
    commits,
    prs,
    issues,
    contributedTo,
    rank,
    languages,
  };
}

function renderStatsCardSvg(data, mode) {
  const isDark = mode === 'dark';
  const bg = isDark ? '#111216' : '#fbfbfd';
  const border = isDark ? '#3f3f46' : '#d4d4d8';
  const titleColor = isDark ? '#ffffff' : '#050505';
  const textColor = isDark ? '#d4d4d8' : '#3f3f46';
  const valueColor = isDark ? '#f5f5f7' : '#050505';
  const iconColor = isDark ? '#e4e4e7' : '#18181b';
  const ringTrack = isDark ? '#27272a' : '#e4e4e7';
  const ringArc = isDark ? '#f5f5f7' : '#050505';

  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const progressFraction = Math.max(0.15, Math.min(0.95, (100 - data.rank.percentile) / 100));
  const dashOffset = (circumference * (1 - progressFraction)).toFixed(2);

  const rows = [
    {
      label: 'Total Stars Earned:',
      value: data.stars,
      icon: 'M8 .25a.75.75 0 0 1 .673.418l1.882 3.815 4.21.612a.75.75 0 0 1 .416 1.279l-3.046 2.97.719 4.192a.751.751 0 0 1-1.088.791L8 12.347l-3.766 1.98a.75.75 0 0 1-1.088-.79l.72-4.194L.818 6.374a.75.75 0 0 1 .416-1.28l4.21-.611L7.327.668A.75.75 0 0 1 8 .25Z',
    },
    {
      label: 'Total Commits (last year):',
      value: data.commits,
      icon: 'M1.643 3.143.427 1.927A.25.25 0 0 0 0 2.104V5.75c0 .138.112.25.25.25h3.646a.25.25 0 0 0 .177-.427L2.715 4.215a6.5 6.5 0 1 1-1.18 4.458.75.75 0 1 0-1.493.154 8.001 8.001 0 1 0 1.6-5.684ZM7.75 4a.75.75 0 0 1 .75.75v2.992l2.028.812a.75.75 0 0 1-.557 1.392l-2.5-1A.751.751 0 0 1 7 8.25v-3.5A.75.75 0 0 1 7.75 4Z',
    },
    {
      label: 'Total PRs:',
      value: data.prs,
      icon: 'M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354Z',
    },
    {
      label: 'Total Issues:',
      value: data.issues,
      icon: 'M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z',
    },
    {
      label: 'Contributed to (last year):',
      value: data.contributedTo,
      icon: 'M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.714 1.7.75.75 0 1 1-1.072 1.05A2.495 2.495 0 0 1 2 11.5Zm10.5-1h-8a1 1 0 0 0-1 1v6.708A2.486 2.486 0 0 1 4.5 9h8Z',
    },
  ];

  const rowsSvg = rows
    .map((row, idx) => {
      const y = 64 + idx * 25;
      return `
  <g transform="translate(26, ${y})">
    <svg width="16" height="16" viewBox="0 0 16 16" y="-12" fill="${iconColor}">
      <path fill-rule="evenodd" d="${row.icon}" />
    </svg>
    <text x="26" y="0" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="13.5" font-weight="600" fill="${textColor}">${escapeXml(row.label)}</text>
    <text x="234" y="0" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="13.5" font-weight="700" fill="${valueColor}">${row.value}</text>
  </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="495" height="195" viewBox="0 0 495 195" role="img" aria-label="${escapeXml(DISPLAY_NAME)}'s GitHub Stats">
  <rect x="0.75" y="0.75" width="493.5" height="193.5" rx="8" fill="${bg}" stroke="${border}" stroke-width="1.2" />

  <text x="26" y="34" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="18" font-weight="700" letter-spacing="-0.02em" fill="${titleColor}">${escapeXml(DISPLAY_NAME)}'s GitHub Stats</text>

  ${rowsSvg}

  <!-- Circular Rank Ring -->
  <g transform="translate(405, 108)">
    <circle cx="0" cy="0" r="${radius}" fill="none" stroke="${ringTrack}" stroke-width="6" />
    <circle cx="0" cy="0" r="${radius}" fill="none" stroke="${ringArc}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${dashOffset}" transform="rotate(-90)" />
    <text x="0" y="7" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="22" font-weight="800" fill="${titleColor}">${escapeXml(data.rank.level)}</text>
  </g>
</svg>
`;
}

function renderTopLangsCardSvg(data, mode) {
  const isDark = mode === 'dark';
  const bg = isDark ? '#111216' : '#fbfbfd';
  const border = isDark ? '#3f3f46' : '#d4d4d8';
  const titleColor = isDark ? '#ffffff' : '#050505';
  const textColor = isDark ? '#d4d4d8' : '#3f3f46';
  const trackColor = isDark ? '#27272a' : '#e4e4e7';

  const barX = 26;
  const barY = 56;
  const barW = 443;
  const barH = 10;

  let cursorX = barX;
  const barSegments = data.languages
    .map((lang, idx) => {
      const w = Math.max(4, Math.round((lang.pct / 100) * barW));
      const actualW = idx === data.languages.length - 1 ? Math.max(4, barX + barW - cursorX) : w;
      const rect = `<rect x="${cursorX}" y="${barY}" width="${actualW}" height="${barH}" fill="${lang.color}" />`;
      cursorX += actualW;
      return rect;
    })
    .join('\n    ');

  const legendRows = data.languages
    .map((lang, idx) => {
      const col = idx < 3 ? 0 : 1;
      const row = idx % 3;
      const x = col === 0 ? 26 : 254;
      const y = 98 + row * 30;
      return `
  <g transform="translate(${x}, ${y})">
    <circle cx="6" cy="-4.5" r="5" fill="${lang.color}" />
    <text x="19" y="0" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="13.5" font-weight="500" fill="${textColor}">${escapeXml(lang.name)} ${lang.pct.toFixed(2)}%</text>
  </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="495" height="195" viewBox="0 0 495 195" role="img" aria-label="Most Used Languages">
  <defs>
    <clipPath id="langBarClip-${mode}">
      <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="5" />
    </clipPath>
  </defs>

  <rect x="0.75" y="0.75" width="493.5" height="193.5" rx="8" fill="${bg}" stroke="${border}" stroke-width="1.2" />

  <text x="26" y="34" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="18" font-weight="700" letter-spacing="-0.02em" fill="${titleColor}">Most Used Languages</text>

  <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="5" fill="${trackColor}" />
  <g clip-path="url(#langBarClip-${mode})">
    ${barSegments}
  </g>

  ${legendRows}
</svg>
`;
}

async function main() {
  const data = await fetchStatsData();
  mkdirSync(resolve('assets'), { recursive: true });

  writeFileSync(resolve('assets/github-stats-light.svg'), renderStatsCardSvg(data, 'light'), 'utf8');
  writeFileSync(resolve('assets/github-stats-dark.svg'), renderStatsCardSvg(data, 'dark'), 'utf8');
  writeFileSync(resolve('assets/top-langs-light.svg'), renderTopLangsCardSvg(data, 'light'), 'utf8');
  writeFileSync(resolve('assets/top-langs-dark.svg'), renderTopLangsCardSvg(data, 'dark'), 'utf8');

  console.log('Generated GitHub Stats cards:', JSON.stringify({
    stars: data.stars,
    commits: data.commits,
    prs: data.prs,
    issues: data.issues,
    contributedTo: data.contributedTo,
    rank: data.rank.level,
    languages: data.languages.map((l) => `${l.name} ${l.pct.toFixed(2)}%`),
  }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
