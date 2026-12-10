import fs from 'fs';
import path from 'path';

const blogDir = path.join(process.cwd(), 'blog');
const files = fs.readdirSync(blogDir).filter(f => f.endsWith('.html') && f !== 'index.html');

let cardsHtml = '';

files.forEach(file => {
  const filePath = path.join(blogDir, file);
  const html = fs.readFileSync(filePath, 'utf-8');
  
  const titleMatch = html.match(/<h1[^>]*>(.*?)<\/h1>/is);
  const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '') : file.replace('.html', '').replace(/-/g, ' ');
  
  const descMatch = html.match(/<meta\s+name=["']description["']\s+content=["'](.*?)["']/i);
  const desc = descMatch ? descMatch[1] : '';

  const slug = file.replace('.html', '');

  cardsHtml += `
          <a href="/blog/${slug}" class="blog-card" style="display: block; text-decoration: none; background: rgba(255, 255, 255, 0.03); border: 1px solid rgba(255, 255, 255, 0.08); border-radius: 12px; overflow: hidden; transition: transform 0.3s ease, border-color 0.3s ease;">
            <div style="padding: 24px;">
              <h3 style="color: #fff; font-size: 20px; margin-bottom: 12px; line-height: 1.4;">${title}</h3>
              <p style="color: #9ca3af; font-size: 15px; line-height: 1.6; margin-bottom: 0;">${desc}</p>
            </div>
            <div style="padding: 16px 24px; border-top: 1px solid rgba(255, 255, 255, 0.05); color: #06b6d4; font-size: 14px; font-weight: 600;">
              Read Guide &rarr;
            </div>
          </a>`;
});

const indexHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Blog & Guides | imagedownloader.org</title>
  <meta name="description" content="Read our latest guides, tutorials, and comparisons on how to bulk download images from any website using the best tools available." />
  <link rel="canonical" href="https://imagedownloader.org/blog/" />
  
  <link rel="icon" type="image/png" href="/favicon.png">
  <link rel="stylesheet" href="/src/css/fonts.css">
  <link rel="stylesheet" href="/src/css/style.css">
</head>
<body>
  <div class="bg-gradient-overlay"></div>

  <header>
    <div class="container header-container">
      <a href="/" class="logo">
        <img src="/images/app-logo.webp" alt="Logo" width="24" height="24" style="border-radius: 5px;">
        <span>imagedownloader.org</span>
      </a>
      <ul class="nav-links" id="nav-links">
        <li><a href="/">Home</a></li>
        <li><a href="/chrome-extension">Extension</a></li>
        <li><a href="/pricing">Pricing</a></li>
        <li><a href="/blog" class="active">Blog</a></li>
      </ul>
    </div>
  </header>

  <main style="padding: 80px 0 120px;">
    <div class="container">
      <div style="text-align: center; margin-bottom: 60px;">
        <h1 style="font-size: 42px; color: #fff; margin-bottom: 16px;">Guides & Tutorials</h1>
        <p style="font-size: 18px; color: #9ca3af; max-width: 600px; margin: 0 auto;">Everything you need to know about bulk downloading, formatting, and scraping web images securely.</p>
      </div>

      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 24px;">
        ${cardsHtml}
      </div>
    </div>
  </main>

  <!-- FOOTER OMITTED FOR BREVITY BUT CAN BE ADDED -->
  <footer style="border-top: 1px solid rgba(255,255,255,0.1); padding: 40px 0; text-align: center; color: #9ca3af;">
    <p>&copy; 2026 imagedownloader.org. All rights reserved.</p>
  </footer>

  <script type="module" src="/src/js/main.js"></script>
</body>
</html>`;

fs.writeFileSync(path.join(blogDir, 'index.html'), indexHtml, 'utf-8');
console.log('✅ Rebuilt blog/index.html to link ALL ' + files.length + ' posts!');
