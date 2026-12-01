import { describe, expect, it } from 'vitest';
import { renderHeadTags, type PageHeadTags } from './headTags';

const head: PageHeadTags = {
  title: 'Free Bouldering Guidebooks | Roshka & "Cave"',
  description: 'Free climbing guidebooks: Roshka <b>',
  image: 'https://crags-for-all.web.app/header-bg.png',
  keywords: ['Roshka bouldering', 'Roshka climbing', 'Roshka guidebook'],
  jsonLd: [{ '@type': 'WebSite', name: 'Crag Explorer </script>' }],
};

describe('renderHeadTags', () => {
  const html = renderHeadTags(head).join('\n');

  it('writes the title, description, and preview tags with a fixed site name', () => {
    expect(html).toContain('<title>Free Bouldering Guidebooks | Roshka &amp; &quot;Cave&quot;</title>');
    expect(html).toContain('<meta name="description" content="Free climbing guidebooks: Roshka &lt;b&gt;">');
    expect(html).toContain('<meta property="og:image" content="https://crags-for-all.web.app/header-bg.png">');
    expect(html).toContain('<meta property="og:site_name" content="Crag Explorer">');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
  });

  it('writes the keywords as one comma-separated tag, and none when there are no keywords', () => {
    expect(html).toContain(
      '<meta name="keywords" content="Roshka bouldering, Roshka climbing, Roshka guidebook">',
    );
    expect(renderHeadTags({ ...head, keywords: [] }).join('\n')).not.toContain('keywords');
  });

  it('keeps a crag name with a comma as one keyword phrase', () => {
    const tags = renderHeadTags({
      ...head,
      keywords: ['Roshka, Upper Wall bouldering', 'Roshka ,, Upper Wall guidebook', ' , '],
    }).join('\n');
    expect(tags).toContain(
      '<meta name="keywords" content="Roshka Upper Wall bouldering, Roshka Upper Wall guidebook">',
    );
  });

  it('writes a phrase once when two phrases are the same after their commas go', () => {
    const tags = renderHeadTags({
      ...head,
      keywords: ['A, B climbing', 'A, B guidebook', 'A B climbing', 'A B guidebook'],
    });
    expect(tags).toContain('<meta name="keywords" content="A B climbing, A B guidebook">');
  });

  it('leaves out every tag that would name one URL for all paths', () => {
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('og:url');
    expect(html).not.toContain('twitter:url');
  });

  it('keeps a closing script tag in the data from ending the JSON-LD block', () => {
    const blocks = html.match(/<script type="application\/ld\+json">/g) ?? [];
    expect(blocks).toHaveLength(1);
    expect(html).toContain('Crag Explorer \\u003c/script>');
    expect(html.match(/<\/script>/g)).toHaveLength(1);
  });
});
