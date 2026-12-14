import { onRequest as extractRequest } from '../api/extract.js';
import { onRequest as proxyRequest } from '../api/proxy.js';
import { onRequest as submitFormRequest } from '../api/submit-form.js';

const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "upgrade-insecure-requests; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'X-XSS-Protection': '1; mode=block',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Cross-Origin-Resource-Policy': 'same-site'
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    let response;

    // API Routes mapping & static assets fallback
    if (url.pathname === '/api/extract') {
      response = await extractRequest({ request, env, params: {}, next: () => {} });
    } else if (url.pathname === '/api/proxy') {
      response = await proxyRequest({ request, env, params: {}, next: () => {} });
    } else if (url.pathname === '/api/submit-form') {
      response = await submitFormRequest({ request, env, params: {}, next: () => {} });
    } else if (env.ASSETS) {
      response = await env.ASSETS.fetch(request);
      
      // Clean URL handling for English and localized routes (/contact, /hi/, /hi/contact, /blog)
      if (response.status === 404) {
        const candidates = [];

        if (url.pathname.endsWith('/')) {
          candidates.push(new URL(url.pathname + 'index.html', request.url));
        } else if (!url.pathname.split('/').pop().includes('.')) {
          candidates.push(new URL(url.pathname + '.html', request.url));
          candidates.push(new URL(url.pathname + '/index.html', request.url));
        }

        for (const candidateUrl of candidates) {
          const fallbackRequest = new Request(candidateUrl, request);
          const fallbackResponse = await env.ASSETS.fetch(fallbackRequest);
          if (fallbackResponse.status === 200) {
            response = fallbackResponse;
            break;
          }
        }
      }
    } else {
      response = new Response('Not Found', { status: 404 });
    }

    // Clone response to make headers mutable
    const newResponse = new Response(response.body, response);

    // Apply security headers to non-API pages/assets (API endpoints manage their own CORS)
    if (!url.pathname.startsWith('/api/')) {
      for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
        if (!newResponse.headers.has(key)) {
          newResponse.headers.set(key, value);
        }
      }
    } else {
      newResponse.headers.set('X-Content-Type-Options', 'nosniff');
      newResponse.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    }

    // Apply Cache-Control headers for static assets
    if (response.status >= 200 && response.status < 300) {
      if (url.pathname.startsWith('/assets/')) {
        newResponse.headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      } else if (
        url.pathname.startsWith('/fonts/') ||
        url.pathname.startsWith('/images/') ||
        url.pathname === '/favicon.ico' ||
        url.pathname === '/favicon.png'
      ) {
        newResponse.headers.set('Cache-Control', 'public, max-age=31536000');
      }
    }

    const contentType = newResponse.headers.get('content-type');

    if (contentType) {
      const isText = /^(text\/html|text\/css|application\/javascript|application\/json|image\/svg\+xml)/i.test(contentType);
      if (isText && !contentType.toLowerCase().includes('charset')) {
        newResponse.headers.set('content-type', `${contentType}; charset=utf-8`);
      }
    }

    return newResponse;
  }
};
