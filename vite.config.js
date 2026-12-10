import { defineConfig } from 'vite';
import { resolve } from 'path';
import fs from 'fs';
import { cloudflare } from "@cloudflare/vite-plugin";
import { LanguageRegistry } from './lib/translation/language-registry.js';
import { generateMultilingualSitemap } from './lib/translation/sitemap.js';

function getHtmlInputs() {
  const inputs = {
    main: resolve(__dirname, 'index.html'),
    chrome: resolve(__dirname, 'chrome-extension.html'),
    firefox: resolve(__dirname, 'firefox-extension.html'),
    edge: resolve(__dirname, 'edge-extension.html'),
    brave: resolve(__dirname, 'brave-extension.html'),
    opera: resolve(__dirname, 'opera-extension.html'),
    pricing: resolve(__dirname, 'pricing.html'),
    about: resolve(__dirname, 'about.html'),
    contact: resolve(__dirname, 'contact.html'),
    privacy: resolve(__dirname, 'privacy-policy.html'),
    terms: resolve(__dirname, 'terms-of-service.html'),
    bulk: resolve(__dirname, 'bulk-image-downloader.html'),
    error404: resolve(__dirname, '404.html'),
    install: resolve(__dirname, 'install.html'),
    uninstall: resolve(__dirname, 'uninstall.html'),
    imagedownloader: resolve(__dirname, 'image-downloader.html'),
    imagedownloaderonline: resolve(__dirname, 'image-downloader-online.html'),
    mobileapp: resolve(__dirname, 'mobile-app.html'),
  };

  const blogDir = resolve(__dirname, 'blog');
  if (fs.existsSync(blogDir)) {
    const files = fs.readdirSync(blogDir);
    files.forEach(file => {
      if (file.endsWith('.html')) {
        const name = `blog/${file.replace('.html', '')}`;
        inputs[name] = resolve(blogDir, file);
      }
    });
  }

  // Discover published localized HTML inputs for enabled target languages
  try {
    const registry = LanguageRegistry.load(__dirname);
    for (const lang of registry.getEnabledTargets()) {
      const langDir = resolve(__dirname, lang.code);
      if (!fs.existsSync(langDir)) continue;

      const walkLang = (dir, prefix) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = resolve(dir, entry.name);
          if (entry.isDirectory()) {
            walkLang(full, `${prefix}/${entry.name}`);
          } else if (entry.isFile() && entry.name.endsWith('.html')) {
            const inputKey = `${prefix}/${entry.name.replace('.html', '')}`;
            inputs[inputKey] = full;
          }
        }
      };

      walkLang(langDir, lang.code);
    }
  } catch (err) {
    console.warn('Skipping localized HTML discovery:', err.message);
  }

  return inputs;
}

function generateSitemapPlugin() {
  return {
    name: 'generate-sitemap-plugin',
    closeBundle() {
      const result = generateMultilingualSitemap({
        rootDir: __dirname,
        outputDir: resolve(__dirname, 'dist')
      });
      console.log(`Multilingual sitemap generated at dist/sitemap.xml (${result.entries.length} URLs)`);
    }
  };
}

export default defineConfig({
  plugins: [
    process.env.NODE_ENV !== 'production' && cloudflare(),
    {
      name: 'async-css-plugin',
      transformIndexHtml(html) {
        // Find any link tag containing rel="stylesheet"
        const linkRegex = /<link\s+([\s\S]*?)>/gi;
        
        let newHtml = html.replace(linkRegex, (fullMatch, attributes) => {
          if (/rel=["']stylesheet["']/i.test(attributes)) {
            const hrefMatch = attributes.match(/href=["']([^"']+)["']/i);
            if (hrefMatch) {
              const cssUrl = hrefMatch[1];
              
              // If it's the fonts stylesheet, inline it directly
              if (cssUrl.includes('fonts.css')) {
                try {
                  const fontsCssPath = resolve(__dirname, 'src/css/fonts.css');
                  const fontsCssContent = fs.readFileSync(fontsCssPath, 'utf-8');
                  return `<style>${fontsCssContent}</style>`;
                } catch (e) {
                  console.error("Failed to inline fonts.css:", e);
                }
              }
              
              return `<!-- Critical CSS inlined to prevent white flash -->
  <style>
    :root {
      --bg-primary: #0b0f19;
      --text-primary: #f9fafb;
    }
    body {
      background-color: #0b0f19;
      color: #f9fafb;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }
  </style>
  <link rel="stylesheet" href="${cssUrl}">`;
            }
          }
          return fullMatch;
        });
        
        return newHtml;
      }
    },
    generateSitemapPlugin()
  ].filter(Boolean),
  build: {
    rollupOptions: {
      input: getHtmlInputs()
    }
  }
});