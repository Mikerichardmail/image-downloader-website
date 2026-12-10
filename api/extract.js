export async function onRequest(context) {
  const { request } = context;
  const urlObj = new URL(request.url);
  const targetUrlStr = urlObj.searchParams.get('url');

  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  };

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers });
  }

  if (!targetUrlStr) {
    return new Response(JSON.stringify({ error: 'URL parameter is required.' }), { status: 400, headers });
  }

  try {
    let cleanUrlStr = targetUrlStr.trim();
    if (!/^https?:\/\//i.test(cleanUrlStr)) {
      cleanUrlStr = 'http://' + cleanUrlStr;
    }
    const targetUrl = new URL(cleanUrlStr);

    const response = await fetch(targetUrl.href, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5'
      }
    });

    if (!response.ok) {
      return new Response(JSON.stringify({ error: `Failed to fetch target webpage. HTTP Status: ${response.status}` }), {
        status: 502,
        headers
      });
    }

    const images = [];
    const seenUrls = new Set();
    let title = targetUrl.hostname;

    const addImage = (src, alt = '', type = 'inline') => {
      if (!src) return;
      try {
        const absoluteUrl = new URL(src, targetUrl.href).href;
        if (!seenUrls.has(absoluteUrl) && !absoluteUrl.startsWith('data:image/')) {
          seenUrls.add(absoluteUrl);
          
          let fileExtension = 'jpg';
          try {
            const pathOnly = absoluteUrl.split('?')[0].split('#')[0];
            const ext = pathOnly.split('.').pop().toLowerCase();
            if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg', 'bmp', 'ico', 'avif'].includes(ext)) {
              fileExtension = ext === 'jpeg' ? 'jpg' : ext;
            }
          } catch(e) {}

          images.push({
            url: absoluteUrl,
            alt: alt.trim(),
            ext: fileExtension,
            sourceType: type
          });
        }
      } catch (e) {
        // Skip invalid URL creations
      }
    };

    const extractBestSrcset = (srcsetString) => {
      if (!srcsetString) return null;
      const parts = srcsetString.split(',').map(s => s.trim()).filter(Boolean);
      let bestUrl = null;
      let maxWidth = -1;
      for (const part of parts) {
        const [url, size] = part.split(/\s+/);
        if (size && size.endsWith('w')) {
          const w = parseInt(size, 10);
          if (w > maxWidth) {
            maxWidth = w;
            bestUrl = url;
          }
        } else if (!bestUrl) {
          bestUrl = url; // fallback to first
        }
      }
      return bestUrl;
    };

    class TitleHandler {
      text(text) {
        if (text.text.trim()) title = text.text.trim();
      }
    }

    class ImgHandler {
      element(el) {
        const alt = el.getAttribute('alt') || '';
        const srcset = el.getAttribute('srcset') || el.getAttribute('data-srcset');
        let src = el.getAttribute('src') || el.getAttribute('data-src') || el.getAttribute('data-original');
        
        if (srcset) {
          const bestSrc = extractBestSrcset(srcset);
          if (bestSrc) src = bestSrc;
        }
        
        if (src) addImage(src, alt, 'standard-img');
      }
    }

    class SourceHandler {
      element(el) {
        const srcset = el.getAttribute('srcset');
        if (srcset) {
          const bestSrc = extractBestSrcset(srcset);
          if (bestSrc) addImage(bestSrc, '', 'picture-source');
        }
      }
    }

    class MetaHandler {
      element(el) {
        const prop = el.getAttribute('property') || el.getAttribute('name');
        if (prop === 'og:image' || prop === 'twitter:image') {
          const content = el.getAttribute('content');
          if (content) addImage(content, 'Social Preview Image', 'meta-tag');
        }
      }
    }

    class IconHandler {
      element(el) {
        const href = el.getAttribute('href');
        if (href) addImage(href, 'Site Icon/Favicon', 'favicon');
      }
    }

    // Use HTMLRewriter to robustly parse the document
    const rewriter = new HTMLRewriter()
      .on('title', new TitleHandler())
      .on('img', new ImgHandler())
      .on('picture > source', new SourceHandler())
      .on('meta', new MetaHandler())
      .on('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]', new IconHandler());

    const htmlText = await rewriter.transform(response).text();

    // We still use regex for background images since HTMLRewriter does not parse CSS text natively
    const bgUrlRegex = /url\(["']?([^'")\s]+)["']?\)/gi;
    let match;
    while ((match = bgUrlRegex.exec(htmlText)) !== null) {
      addImage(match[1], 'CSS Background Image', 'css-bg');
    }

    return new Response(JSON.stringify({ title, images }), {
      status: 200,
      headers
    });

  } catch (error) {
    return new Response(JSON.stringify({ error: `Extraction error: ${error.message}` }), {
      status: 400,
      headers
    });
  }
}
