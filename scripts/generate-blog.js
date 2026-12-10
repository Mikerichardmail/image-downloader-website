import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const blogDir = path.join(__dirname, '..', 'blog');

export function createBlogPost(meta, contentHtml, schemaJsonLd) {
  const filePath = path.join(blogDir, `${meta.slug}.html`);
  
  const fullHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  
  <!-- PRIMARY SEO -->
  <title>${meta.title} | imagedownloader.org</title>
  <meta name="description" content="${meta.description}" />
  <meta name="keywords" content="${meta.keywords}" />
  <link rel="canonical" href="https://imagedownloader.org/blog/${meta.slug}" />

  <!-- OPEN GRAPH -->
  <meta property="og:title" content="${meta.title}" />
  <meta property="og:description" content="${meta.description}" />
  <meta property="og:image" content="https://imagedownloader.org/og/${meta.slug}.png" />
  <meta property="og:url" content="https://imagedownloader.org/blog/${meta.slug}" />
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="imagedownloader.org" />

  <!-- TWITTER CARD -->
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${meta.title}" />
  <meta name="twitter:description" content="${meta.description}" />
  <meta name="twitter:image" content="https://imagedownloader.org/og/${meta.slug}.png" />
  <meta name="robots" content="index, follow" />

  <!-- FAVICONS -->
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="shortcut icon" href="/favicon.ico">
  
  <!-- CSS -->
  <link rel="preload" href="/fonts/UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="/fonts/QGYvz_MVcBeNP4NJtEtq.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="/src/css/fonts.css">
  <link rel="stylesheet" href="/src/css/style.css">

  <!-- SCHEMA MARKUPS -->
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    "itemListElement": [
      {
        "@type": "ListItem",
        "position": 1,
        "name": "Home",
        "item": "https://imagedownloader.org"
      },
      {
        "@type": "ListItem",
        "position": 2,
        "name": "Blog",
        "item": "https://imagedownloader.org/blog"
      },
      {
        "@type": "ListItem",
        "position": 3,
        "name": "${meta.breadcrumbTitle || meta.title}",
        "item": "https://imagedownloader.org/blog/${meta.slug}"
      }
    ]
  }
  </script>

  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Article",
    "headline": "${meta.title}",
    "description": "${meta.description}",
    "image": "https://imagedownloader.org/og/${meta.slug}.png",
    "author": {
      "@type": "Organization",
      "name": "imagedownloader.org"
    },
    "publisher": {
      "@type": "Organization",
      "name": "imagedownloader.org",
      "logo": {
        "@type": "ImageObject",
        "url": "https://imagedownloader.org/logo.png"
      }
    },
    "datePublished": "${meta.datePublished || '2026-09-11'}",
    "dateModified": "${meta.dateModified || '2026-09-11'}"
  }
  </script>

  ${schemaJsonLd}
</head>
<body>
  <div class="bg-gradient-overlay"></div>

  <!-- HEADER -->
  <header>
    <div class="container header-container">
      <a href="/" class="logo">
        <img src="/images/app-logo.webp" alt="imagedownloader.org Logo" width="24" height="24" style="border-radius: 5px; object-fit: cover;">
        <span>imagedownloader.org</span>
      </a>
      <ul class="nav-links" id="nav-links">
        <li><a href="/">Home</a></li>
        <li><a href="/chrome-extension">Chrome Extension</a></li>
        <li><a href="/firefox-extension">Firefox Addon</a></li>
        <li><a href="/pricing">Pricing</a></li>
        <li><a href="/blog">Blog</a></li>
      </ul>
      <div class="header-actions">
        <a href="https://chromewebstore.google.com/detail/image-downloader-imagemas/hmghdknfmhfbbdedplpdakfbhflfikhm" class="btn btn-primary" target="_blank" rel="noopener">Install Extension</a>
        <a href="/pricing" class="btn btn-outline-cyan">Get Pro</a>
      </div>
      <div class="menu-toggle" id="menu-toggle">
        <span></span>
        <span></span>
        <span></span>
      </div>
    </div>
  </header>

  <main class="blog-post-page">
    <div class="container">
      <article class="article-content">
        ${contentHtml}
      </article>

      <!-- BOTTOM CONVERSION CTA BANNER -->
      <section class="cta-banner" style="margin: 60px 0; padding: 40px; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.1); border-radius: 16px; text-align: center;">
        <h2 style="font-size: 28px; margin-bottom: 12px; color: #fff;">Need to Bulk Download from Hundreds of URLs?</h2>
        <p style="font-size: 16px; color: #9ca3af; max-width: 600px; margin: 0 auto 24px;">Extract full-resolution photos, bypass right-click disabling, and download thousands of images as clean ZIP files in seconds.</p>
        <div style="display: flex; gap: 16px; justify-content: center; flex-wrap: wrap;">
          <a href="/" class="btn btn-primary" style="padding: 12px 28px;">Use Free Online Tool</a>
          <a href="/chrome-extension" class="btn btn-outline-cyan" style="padding: 12px 28px;">Install Chrome Extension</a>
        </div>
      </section>
    </div>
  </main>

  <!-- FOOTER -->
  <footer>
    <div class="container">
      <div class="footer-grid">
        <div class="footer-brand">
          <a href="/" class="logo">
            <img src="/images/app-logo.webp" alt="imagedownloader.org Logo" width="24" height="24" style="border-radius: 5px; object-fit: cover;">
            <span>imagedownloader.org</span>
          </a>
          <p>imagedownloader.org is a free image downloader — a web tool and browser extension for designers, developers, and researchers to bulk download images from any website. Created by ConverterWordToPDF Labs.</p>
          <div class="footer-app-badge">
            <a href="https://play.google.com/store/apps/details?id=com.imagedownloader" id="google-play-link" target="_blank" rel="noopener" aria-label="Download Image Downloader on Google Play">
              <img src="/images/GetItOnGooglePlay_Badge_Web_color_English.webp" alt="Get it on Google Play" loading="lazy" width="185" height="55">
            </a>
          </div>
        </div>
        <div class="footer-links">
          <div class="footer-title">Extensions</div>
          <ul>
            <li><a href="/chrome-extension">Chrome Extension</a></li>
            <li><a href="/firefox-extension">Firefox Addon</a></li>
            <li><a href="/edge-extension">Edge Extension</a></li>
            <li><a href="/brave-extension">Brave Extension</a></li>
            <li><a href="/opera-extension">Opera Extension</a></li>
          </ul>
        </div>
        <div class="footer-links">
          <div class="footer-title">Legal</div>
          <ul>
            <li><a href="/privacy-policy">Privacy Policy</a></li>
            <li><a href="/terms-of-service">Terms of Service</a></li>
          </ul>
        </div>
        <div class="footer-links">
          <div class="footer-title">Support</div>
          <ul>
            <li><a href="/about">About Us</a></li>
            <li><a href="/contact">Contact Support</a></li>
            <li><a href="/pricing">Pro Pricing</a></li>
            <li><a href="/install">Extension Installed</a></li>
            <li><a href="/uninstall">Extension Uninstalled</a></li>
          </ul>
        </div>
      </div>
      <div class="footer-bottom">
        <p>&copy; 2026 imagedownloader.org. All rights reserved.</p>
        <p>Built with privacy in mind. No trackers.</p>
      </div>
    </div>
  </footer>

  <script type="module" src="/src/js/main.js"></script>
</body>
</html>`;

  fs.writeFileSync(filePath, fullHtml, 'utf8');
  console.log(`✅ Blog post written to ${filePath}`);
}
