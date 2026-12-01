import { execSync } from 'child_process';
import { writeFileSync } from 'fs';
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

async function main() {
  try {
    log('🔨 Starting build process...', 'blue');

    // shared-crag dist/ is gitignored; package main/types point at dist.
    const sharedCragRoot = path.resolve(__dirname, '../../packages/shared-crag');
    log('📦 Building @crag-to-all/shared-crag...', 'blue');
    execSync('npm ci', { cwd: sharedCragRoot, stdio: 'inherit' });
    execSync('npm run build', { cwd: sharedCragRoot, stdio: 'inherit' });
    log('✅ shared-crag build complete', 'green');
    
    // Step 1: TypeScript compilation
    log('📝 Compiling TypeScript...', 'blue');
    execSync('npx tsc', { stdio: 'inherit' });
    log('✅ TypeScript compilation complete', 'green');
    
    // Step 2: Vite build
    log('⚡ Running Vite build...', 'blue');
    execSync('npx vite build', { stdio: 'inherit' });
    log('✅ Vite build complete', 'green');

    // The SEO patch script writes the full sitemap after each deploy. This
    // homepage-only one keeps /sitemap.xml valid until then, or if that step fails.
    const { renderSitemap } = await import('@crag-to-all/shared-crag');
    const origin = process.env.SITE_ORIGIN?.trim() || 'https://crags-for-all.web.app';
    writeFileSync(path.resolve(__dirname, '../dist/sitemap.xml'), renderSitemap(origin, []));
    log('🗺️ Wrote fallback sitemap.xml', 'green');

    log('🎉 Build process completed successfully!', 'green');
    
  } catch (error) {
    log(`❌ Build failed: ${error.message}`, 'red');
    process.exit(1);
  }
}

// Run the build script
main(); 