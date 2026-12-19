import { defineConfig, type Plugin } from 'vite';

// Content Security Policy for the production build.
// Only added at build time, because the Vite dev server needs inline scripts and websockets.
//
// The app itself never loads anything from the network. `https:` in img/style/font-src
// only exists so the "Load remote content" switch can work inside the sandboxed email
// iframe (a srcdoc iframe inherits this policy, plus its own stricter one).
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline' https:",
  "img-src 'self' blob: data: https:",
  "font-src 'self' data: https:",
  "worker-src 'self'",
  "connect-src 'self'",
  "frame-src 'none'",
  "child-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

function cspPlugin(): Plugin {
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<!-- CSP -->',
        `<meta http-equiv="Content-Security-Policy" content="${CSP}">`,
      );
    },
  };
}

export default defineConfig({
  // Relative paths so the build works on GitHub Pages under /<repo-name>/.
  base: './',
  plugins: [cspPlugin()],
  build: { target: 'es2022', sourcemap: false },
});
