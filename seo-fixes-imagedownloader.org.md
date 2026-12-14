# SEO & developer fixes for https://imagedownloader.org
Audited with DotPlus SEO Audit on 14 Dec 2026, 09:41:47 - score 83% (A), 32 issues, 9 quick wins.
Detected stack: Cloudflare

## 1. [Error] Product Sitemap
*Sitemap Analysis - high impact - Medium fix*

NOT FOUND — All product pages — critical for product indexing Create at: /product-sitemap.xml

- [ ] Done

## 2. [Error] HTTP Security Headers
*Developer & Performance - high impact - Medium fix*

Only 0/6 security headers — site vulnerable.

**Fix for Cloudflare:**
```
Rules -> Transform Rules -> Modify Response Header -> Set static, one entry per header:
Strict-Transport-Security: max-age=31536000; includeSubDomains
Content-Security-Policy: upgrade-insecure-requests; object-src 'none'; base-uri 'self'; frame-ancestors 'self'
X-Frame-Options: SAMEORIGIN
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

**General fix:**
```
Configure security headers in Nginx/Apache/.htaccess or CDN.
```

- X-Content-Type-Options: ❌ Missing
- X-Frame-Options: ❌ Missing
- HSTS: ❌ Missing
- Content-Security-Policy: ❌ Missing
- Referrer-Policy: ❌ Missing
- Permissions-Policy: ❌ Missing

- [ ] Done

## 3. [Error] Form Field Labels
*Accessibility - high impact - Medium fix*

2 of 4 form field(s) have no label - screen-reader users hear only "edit text".

**How to fix:**
```
Give every field a visible <label for="field-id">, or at least aria-label="..." for search boxes:
<label for="email">E-mail</label>
<input id="email" type="email" name="email">
```

- #1: <input id="width-slider" max="1920" min="0" type="range" value="0"/>
- #2: <input id="height-slider" max="1080" min="0" type="range" value="0"/>
- #3: <input id="url-input" placeholder="Paste website URL here (e.g., example.com)" required=""...

- [ ] Done

## 4. [Warning] Meta Description
*On-Page SEO - high impact - Easy fix - quick win*

Meta description 146 chars (ideal 150-160): "Free image downloader tool. Paste any URL to download images from any …"

**How to fix:**
```
Edit meta description to be 150–160 chars. Include primary keyword and a call-to-action.
```

- Current Description: Free image downloader tool. Paste any URL to download images from any website instantly. Filter by size and format, save as ZIP. No signup needed.
- Length: 146 characters
- Ideal Range: 150–160 characters
- Status: ⚠️ Acceptable

- [ ] Done

## 5. [Warning] HSTS Header
*Security Audit - high impact - Easy fix - quick win*

Missing Strict-Transport-Security header — browsers may fall back to HTTP.

**Fix for Cloudflare:**
```
SSL/TLS -> Edge Certificates -> HTTP Strict Transport Security (HSTS) -> Enable.
```

**General fix:**
```
Nginx:
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains; preload" always;

Apache:
Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"

IIS (web.config):
<httpProtocol>
  <customHeaders>
    <add name="Strict-Transport-Security" value="max-age=31536000; includeSubDomains; preload" />
  </customHeaders>
</httpProtocol>
```

- [ ] Done

## 6. [Warning] Clickjacking Protection (X-Frame-Options)
*Security Audit - high impact - Easy fix - quick win*

Missing X-Frame-Options — site can be embedded in iframes (clickjacking risk).

**Fix for Cloudflare:**
```
Rules -> Transform Rules -> Modify Response Header -> Set static: X-Frame-Options = SAMEORIGIN
```

**General fix:**
```
Nginx:
add_header X-Frame-Options "SAMEORIGIN" always;

Apache:
Header always set X-Frame-Options "SAMEORIGIN"

IIS (web.config):
<httpProtocol>
  <customHeaders>
    <add name="X-Frame-Options" value="SAMEORIGIN" />
  </customHeaders>
</httpProtocol>

Note: DENY = blocks all iframes, SAMEORIGIN = allows only same domain.
```

- [ ] Done

## 7. [Warning] DMARC Policy (E-mail Spoofing)
*Security Audit - high impact - Easy fix - quick win*

No DMARC record - Gmail, Yahoo and Outlook cannot tell what to do with fake @imagedownloader.org e-mail.

**How to fix:**
```
Add a TXT record named _dmarc.imagedownloader.org:
v=DMARC1; p=none; rua=mailto:dmarc@imagedownloader.org
Watch the reports for 2-4 weeks, then tighten to p=quarantine and finally p=reject.
DMARC needs SPF and/or DKIM to be set up first.
```

- [ ] Done

## 8. [Warning] Image Lazy Loading
*Developer & Performance - medium impact - Easy fix - quick win*

Only 2/4 images lazy loaded (50%).

**How to fix:**
```
Add loading="lazy" to all below-the-fold images.
```

- [ ] Done

## 9. [Warning] Font Display Strategy
*Developer & Performance - medium impact - Easy fix - quick win*

2 font link(s) found but no font-display strategy detected.

**How to fix:**
```
Add font-display: swap; in @font-face or use &display=swap in Google Fonts URL.
```

- [ ] Done

## 10. [Warning] MIME Sniffing Protection (X-Content-Type-Options)
*Security Audit - medium impact - Easy fix - quick win*

Missing X-Content-Type-Options: nosniff — browser may guess content types (MIME sniffing attack).

**Fix for Cloudflare:**
```
Rules -> Transform Rules -> Modify Response Header -> Set static: X-Content-Type-Options = nosniff
```

**General fix:**
```
Nginx:
add_header X-Content-Type-Options "nosniff" always;

Apache:
Header always set X-Content-Type-Options "nosniff"

IIS (web.config):
<httpProtocol>
  <customHeaders>
    <add name="X-Content-Type-Options" value="nosniff" />
  </customHeaders>
</httpProtocol>

This stops browsers from treating a .jpg file as executable JavaScript etc.
```

- [ ] Done

## 11. [Warning] XSS Protection Header
*Security Audit - medium impact - Easy fix - quick win*

Missing X-XSS-Protection header — older browsers lack built-in XSS filter.

**Fix for Cloudflare:**
```
Rules -> Transform Rules -> Modify Response Header -> Set static: X-XSS-Protection = 1; mode=block
```

**General fix:**
```
Nginx:
add_header X-XSS-Protection "1; mode=block" always;

Apache:
Header always set X-XSS-Protection "1; mode=block"

IIS (web.config):
<httpProtocol>
  <customHeaders>
    <add name="X-XSS-Protection" value="1; mode=block" />
  </customHeaders>
</httpProtocol>

Note: Modern browsers use CSP instead, but this header helps IE/older Edge.
```

- [ ] Done

## 12. [Warning] Referrer Policy
*Security Audit - medium impact - Easy fix - quick win*

No Referrer-Policy — full URL may leak to third-party sites when users click links.

**Fix for Cloudflare:**
```
Rules -> Transform Rules -> Modify Response Header -> Set static: Referrer-Policy = strict-origin-when-cross-origin
```

**General fix:**
```
Nginx:
add_header Referrer-Policy "strict-origin-when-cross-origin" always;

Apache:
Header always set Referrer-Policy "strict-origin-when-cross-origin"

IIS (web.config):
<httpProtocol>
  <customHeaders>
    <add name="Referrer-Policy" value="strict-origin-when-cross-origin" />
  </customHeaders>
</httpProtocol>

This prevents your full page URL from leaking to external sites via the Referer header.
```

- [ ] Done

## 13. [Warning] AI Crawler Firewall Test
*AI Search Readiness - high impact - Medium fix*

Your server or CDN refused our test request with the GPTBot (HTTP 403), ClaudeBot (HTTP 403), PerplexityBot (HTTP 403) user-agent, while browsers get HTTP 200. Cloudflare "Block AI bots" and some WAF / hosting rules do this.

**How to fix:**
```
Cloudflare: Security -> Bots -> turn OFF "Block AI Scrapers and Crawlers", or in AI Crawl Control allow OAI-SearchBot, ChatGPT-User, Claude-SearchBot and PerplexityBot.
Also check WAF custom rules, Wordfence / Sucuri / hosting "bot protection" for user-agent blocks.
Note: some firewalls treat our test differently from the real (verified) crawler - confirm in your CDN logs.
```

- GPTBot: HTTP 403
- ClaudeBot: HTTP 403
- PerplexityBot: HTTP 403

- [ ] Done

## 14. [Warning] HTTP/2 or HTTP/3
*Developer & Performance - high impact - Hard fix*

HTTP/2 could not be confirmed. Verify server supports HTTP/2.

**Fix for Cloudflare:**
```
Speed -> Optimization -> Protocol Optimization: HTTP/2 and HTTP/3 (QUIC).
```

**General fix:**
```
Enable HTTP/2 in Nginx (listen 443 ssl http2) or Apache (mod_http2).
```

- [ ] Done

## 15. [Warning] Content Security Policy (CSP)
*Security Audit - high impact - Hard fix*

No Content-Security-Policy header — XSS attacks are harder to prevent without CSP.

**Fix for Cloudflare:**
```
Rules -> Transform Rules -> Modify Response Header -> Set static: Content-Security-Policy = upgrade-insecure-requests; object-src 'none'; base-uri 'self'; frame-ancestors 'self'
```

**General fix:**
```
Nginx:
add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline' cdnjs.cloudflare.com; object-src 'none';" always;

Apache:
Header always set Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline'; object-src 'none';"

IIS (web.config):
<httpProtocol>
  <customHeaders>
    <add name="Content-Security-Policy" value="default-src 'self'; script-src 'self' 'unsafe-inline'; object-src 'none';" />
  </customHeaders>
</httpProtocol>
```

- [ ] Done

## 16. [Warning] Category Sitemap
*Sitemap Analysis - medium impact - Medium fix*

Not found — Product category and collection pages Recommended: /category-sitemap.xml

- [ ] Done

## 17. [Warning] Image Sitemap
*Sitemap Analysis - medium impact - Medium fix*

Not found — Product images for Google Image Search traffic Recommended: /image-sitemap.xml

- [ ] Done

## 18. [Warning] Schema: Organization
*Schema Validation - medium impact - Medium fix*

All required fields ✓. 1 recommended field(s) missing: contactPoint.

**How to fix:**
```
Add recommended fields to improve rich snippet quality: contactPoint.
```

- [Required] name: ImageDownloader
- [Recommended] url: https://imagedownloader.org
- [Recommended] logo: https://imagedownloader.org/logo.png
- [Recommended] contactPoint: — not set
- [Recommended] sameAs: ['https://chromewebstore.google.com/detail/image-downloader-
- [Recommended] description: Free browser extension to download images from any website. 

- [ ] Done

## 19. [Warning] Schema: WebSite
*Schema Validation - medium impact - Medium fix*

All required fields ✓. 2 recommended field(s) missing: description, sameAs.

**How to fix:**
```
Add recommended fields to improve rich snippet quality: description, sameAs.
```

- [Required] name: ImageDownloader.org
- [Required] url: https://imagedownloader.org
- [Recommended] potentialAction: {'@type': 'SearchAction', 'target': 'https://imagedownloader
- [Recommended] description: — not set
- [Recommended] sameAs: — not set

- [ ] Done

## 20. [Warning] Broken Resources
*Developer & Performance - medium impact - Medium fix*

2 image or other file(s) failed to load.

**How to fix:**
```
Fix or remove every file that fails: update the path, re-upload the file, or delete the <script>/<link>/<img> tag (old plugins and themes often leave dead references). Check them in DevTools -> Network, filter by status.
```

- Other - 403: https://chromewebstore.google.com/detail/image-downloader-imagemas/hmghdknfmhfbbdedplpdakfbhflfikhm
- Image - 404: https://imagedownloader.org/src/images/crx-badge-install.webp

- [ ] Done

## 21. [Warning] Static Asset Caching & Compression
*Developer & Performance - medium impact - Medium fix*

Of 2 CSS/JS file(s): 2 not cached for a week or more - repeat visits re-download them.

**Fix for Cloudflare:**
```
Cloudflare compresses automatically; set Caching -> Configuration -> Browser Cache TTL (or a Cache Rule) for static files.
```

**General fix:**
```
Cache versioned CSS/JS/images/fonts for a long time and compress text files:
nginx:  location ~* \.(css|js|woff2|png|jpe?g|webp|avif|svg)$ { expires 30d; }   gzip on; gzip_types text/css application/javascript;
Apache: ExpiresActive On / ExpiresByType text/css "access plus 30 days" + mod_deflate
IIS:    <staticContent><clientCache cacheControlMode="UseMaxAge" cacheControlMaxAge="30.00:00:00" /></staticContent>
        <urlCompression doStaticCompression="true" doDynamicCompression="true" />
Cloudflare: Caching -> Configuration -> Browser Cache TTL (compression is automatic).
```

- style-B9fkOCpc.css: cache: public, max-age=0, must-revalidate; compression: br
- main-D3PoXhqQ.js: cache: public, max-age=0, must-revalidate; compression: br

- [ ] Done

## 22. [Warning] Permissions Policy
*Security Audit - low impact - Easy fix*

No Permissions-Policy header — browser features (camera, microphone, geolocation) are unrestricted.

**Fix for Cloudflare:**
```
Rules -> Transform Rules -> Modify Response Header -> Set static: Permissions-Policy = camera=(), microphone=(), geolocation=()
```

**General fix:**
```
Nginx:
add_header Permissions-Policy "geolocation=(), microphone=(), camera=()" always;

Apache:
Header always set Permissions-Policy "geolocation=(), microphone=(), camera=()"

IIS (web.config):
<httpProtocol>
  <customHeaders>
    <add name="Permissions-Policy" value="geolocation=(), microphone=(), camera=()" />
  </customHeaders>
</httpProtocol>

This restricts which browser APIs (camera, mic, location) can be used by scripts/iframes.
```

- [ ] Done

## 23. [Warning] security.txt (Vulnerability Disclosure)
*Security Audit - low impact - Easy fix*

No /.well-known/security.txt - people who find a security hole have no official way to tell you.

**How to fix:**
```
Create /.well-known/security.txt (RFC 9116):

Contact: mailto:security@yourdomain.com
Expires: 2027-12-31T23:59:59Z
Preferred-Languages: en, hi
Canonical: https://yourdomain.com/.well-known/security.txt

Generator: https://securitytxt.org
```

- [ ] Done

## 24. [Warning] Cross-Origin Isolation (COOP / CORP)
*Security Audit - low impact - Easy fix*

No Cross-Origin-Opener-Policy - pages you open (or that open you) keep a handle to your window.

**Fix for Cloudflare:**
```
Rules -> Transform Rules -> Modify Response Header -> Set static: Cross-Origin-Opener-Policy = same-origin-allow-popups
```

**General fix:**
```
Add:
Cross-Origin-Opener-Policy: same-origin-allow-popups
Cross-Origin-Resource-Policy: same-site

Use "same-origin-allow-popups" (not "same-origin") if you use pop-up logins or payments (Google sign-in, Razorpay, PayPal), otherwise those pop-ups break.
IIS (web.config): <add name="Cross-Origin-Opener-Policy" value="same-origin-allow-popups" /> inside <httpProtocol><customHeaders>.
```

- Cross-Origin-Opener-Policy: (not set)
- Cross-Origin-Resource-Policy: (not set)
- Cross-Origin-Embedder-Policy: (not set)

- [ ] Done

## 25. [Warning] CAA Record (Certificate Control)
*Security Audit - low impact - Easy fix*

No CAA record - any certificate authority may issue a certificate for imagedownloader.org.

**How to fix:**
```
Add CAA records naming the certificate authorities you use, e.g.
imagedownloader.org.  CAA 0 issue "letsencrypt.org"
imagedownloader.org.  CAA 0 issue "sectigo.com"
imagedownloader.org.  CAA 0 iodef "mailto:security@imagedownloader.org"
Most DNS panels (Cloudflare, GoDaddy, Route 53) have a CAA record type.
```

- [ ] Done

## 26. [Warning] AI Crawler Access (robots.txt)
*AI Search Readiness - low impact - Easy fix*

AI search crawlers are allowed, but training crawlers are blocked (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, meta-externalagent, CCBot).

**How to fix:**
```
Allow the AI search crawlers in robots.txt (keep your private paths blocked):

User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: PerplexityBot
User-agent: Bingbot
User-agent: Googlebot
Allow: /
Disallow: /admin/

Training crawlers (GPTBot, ClaudeBot, Google-Extended, CCBot) are your choice - blocking them does not remove you from AI search answers, but AI models will know less about your brand.
```

- OAI-SearchBot: Allowed - ChatGPT search
- ChatGPT-User: Allowed - ChatGPT (when a user shares a link)
- GPTBot: BLOCKED - OpenAI model training
- Claude-SearchBot: Allowed - Claude search
- Claude-User: Allowed - Claude (when a user shares a link)
- ClaudeBot: BLOCKED - Anthropic model training
- PerplexityBot: Allowed - Perplexity answers
- Googlebot: Allowed - Google Search + AI Overviews
- Google-Extended: BLOCKED - Gemini training & grounding
- Bingbot: Allowed - Bing, Microsoft Copilot, ChatGPT search index

- [ ] Done

## 27. [Warning] Content Freshness Signals
*AI Search Readiness - low impact - Easy fix*

No published / updated date found on the page.

**How to fix:**
```
Show and mark up when the page was last updated:
- visible text: "Last updated: <time datetime="2026-11-27">27 Nov 2026</time>"
- JSON-LD: "dateModified": "2026-11-27" (Article / WebPage)
- blogs: <meta property="article:modified_time" content="2026-11-27T10:00:00+05:30">
Update key pages (prices, offers, stats) at least once a year.
```

- [ ] Done

## 28. [Warning] Bing Webmaster Verification
*AI Search Readiness - low impact - Easy fix*

No Bing verification tag on this page (fine if you verified Bing by DNS or XML file).

**How to fix:**
```
Add the site at https://www.bing.com/webmasters (you can import it from Google Search Console), submit your sitemap and turn on IndexNow. ChatGPT search and Microsoft Copilot rely on the Bing index.
```

- [ ] Done

## 29. [Warning] Social Profiles Linked
*Social & Meta Tags - low impact - Medium fix*

No links to your social media profiles - visitors, Google and AI assistants use them to confirm your brand.

**How to fix:**
```
Link your official profiles (Facebook, Instagram, LinkedIn, YouTube, X) from the header or footer, and list the same URLs in your Organization schema "sameAs".
```

- [ ] Done

## 30. [Warning] Deprecated Browser APIs
*Developer & Performance - low impact - Medium fix*

Chrome reported 1 deprecated or blocked API use(s) - they will stop working in future browser versions.

**How to fix:**
```
Update the libraries or plugins that use them (the messages name the API); typical ones are synchronous XHR, document.domain, unload handlers and third-party cookies.
```

- https://imagedownloader.org/: Images loaded lazily and replaced with placeholders. Load events are deferred. See https://go.microsoft.com/fwlink/?linkid=2048113

- [ ] Done

## 31. [Warning] Landmarks & Skip Link
*Accessibility - low impact - Medium fix*

Add the missing skip link so keyboard and screen-reader users can jump past the menu.

**How to fix:**
```
Wrap the main content in <main id="main"> and put <a class="skip-link" href="#main">Skip to content</a> first in <body> (it can be visible only on keyboard focus).
```

- <main> landmark: Found
- Skip to content link: Missing

- [ ] Done

## 32. [Warning] Inline Scripts & Styles
*Developer & Performance - low impact - Hard fix*

4 inline script(s), 1 inline style block(s).

**How to fix:**
```
Move inline JS to external files. Use CSS classes instead of inline styles.
```

- [ ] Done
