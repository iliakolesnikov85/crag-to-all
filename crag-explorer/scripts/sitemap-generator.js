import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function log(message, color = 'white') {
  const colors = {
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    white: '\x1b[37m',
    reset: '\x1b[0m'
  };
  console.log(`${colors[color]}${message}${colors.reset}`);
}

// Only the homepage is listed. The site is still noindex, and every path is
// served the same patched index.html. That file carries the homepage title,
// description, and JSON-LD, and has no canonical. The app writes a canonical
// and page tags for each path, but only after it runs. A crawler that does
// not run JavaScript sees the homepage tags on every crag page, so listing
// crag URLs would offer it duplicates of the homepage. Revisit this once crag
// pages are served with their own tags and the noindex is lifted.
function renderUrl({ loc, lastmod, changefreq, priority }) {
  return `  <url>
    <loc>${loc}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`;
}

function siteBase() {
  const configured = process.env.VITE_SITE_URL?.trim().replace(/\/$/, '');
  if (configured) return configured;
  log('VITE_SITE_URL is not set. Sitemap uses https://crags-for-all.web.app', 'yellow');
  return 'https://crags-for-all.web.app';
}

function generateSitemap() {
  const currentDate = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
  const base = siteBase();

  const homepage = {
    loc: `${base}/`,
    lastmod: currentDate,
    changefreq: 'weekly',
    priority: '1.0'
  };

  const allUrls = [homepage];

  const sitemapContent = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${allUrls.map(renderUrl).join('\n')}
</urlset>`;

  return { sitemapContent, urlCount: allUrls.length };
}

function main() {
  try {
    log('🗺️  Generating sitemap with current build date...', 'blue');

    const { sitemapContent, urlCount } = generateSitemap();
    // Only the build output gets it. A copy in public/ would be committed and
    // change on every build, because it carries the build date.
    const distPath = path.join(__dirname, '../dist/sitemap.xml');
    if (!fs.existsSync(path.dirname(distPath))) {
      throw new Error('dist/ not found. Run the Vite build first.');
    }
    fs.writeFileSync(distPath, sitemapContent, 'utf8');

    log('✅ Sitemap generated successfully', 'green');
    log(`📅 Updated with date: ${new Date().toISOString().split('T')[0]}`, 'green');
    log(`🔗 ${urlCount} URL(s) listed`, 'green');

    return true;
  } catch (error) {
    log(`❌ Failed to generate sitemap: ${error.message}`, 'red');
    return false;
  }
}

export { main, generateSitemap };

if (process.argv[1] && process.argv[1].endsWith('sitemap-generator.js')) {
  main();
}
