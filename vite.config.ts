import { readFileSync, statSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import autoprefixer from 'autoprefixer';
import { defineConfig, loadEnv, normalizePath, type UserConfig } from 'vite';
import { type Target, viteStaticCopy } from 'vite-plugin-static-copy';
import { watchAndRun } from 'vite-plugin-watch-and-run';

import browserslistToEsbuild from './plugins/browserslistToEsbuild.ts';
import packageJson from './package.json' with { type: 'json' };

const DIR_NAME = dirname(fileURLToPath(import.meta.url));
const CHANGELOG_PATH = resolve(DIR_NAME, 'src/versionNotification.txt');
const PRODUCTION_URL = 'https://web.teamgram.net/a';

const { version: APP_VERSION } = packageJson;
const DEV_BUNDLE_WARMUP_CLIENT_FILES = [
  'src/bundles/auth.ts',
  'src/bundles/main.ts',
  'src/bundles/extra.ts',
  'src/bundles/calls.ts',
  'src/bundles/stars.ts',
];
const IMAGE_ASSET_RE = /\.(?:avif|gif|jpe?g|png|svg|webp)$/i;
const WATCHED_STATIC_COPY_TARGETS: Target[] = [
  {
    src: normalizePath(resolve(DIR_NAME, 'node_modules/opus-recorder/dist/decoderWorker.min.wasm')),
    dest: 'assets',
    rename: { stripBase: true },
  },
];
const UNWATCHED_STATIC_COPY_TARGETS: Target[] = [
  {
    src: normalizePath(resolve(DIR_NAME, 'node_modules/emoji-data-ios/img-apple-64/**/*')),
    dest: '.',
    rename: { stripBase: 2 },
  },
  {
    src: normalizePath(resolve(DIR_NAME, 'node_modules/emoji-data-ios/img-apple-160/**/*')),
    dest: '.',
    rename: { stripBase: 2 },
  },
];

export default defineConfig(({ mode }): UserConfig => {
  const env = loadEnv(mode, process.cwd(), '');
  const {
    HEAD = '',
    HTTPS_CERT_PATH: httpsCertPath = '',
    HTTPS_KEY_PATH: httpsKeyPath = '',
  } = env;
  const appEnv = env.APP_ENV || (mode === 'development' ? 'development' : 'production');
  const appMockedClient = env.APP_MOCKED_CLIENT || '';
  const defaultAppTitle = `Teamgram${appEnv !== 'production' ? ' Beta' : ''}`;
  const baseUrl = env.BASE_URL || PRODUCTION_URL;
  const appTitle = env.APP_TITLE || defaultAppTitle;
  const isProductionApp = appEnv === 'production';
  const appleIcon = isProductionApp ? 'apple-touch-icon' : 'apple-touch-icon-dev';
  const mainIcon = isProductionApp ? 'icon-192x192' : 'icon-dev-192x192';
  const manifest = isProductionApp ? 'site.webmanifest' : 'site_dev.webmanifest';
  const csp = buildCsp(appEnv);
  const isDevelopmentMode = mode === 'development';
  const telegramApiId = env.TELEGRAM_API_ID || '';
  const telegramApiHash = env.TELEGRAM_API_HASH || '';

  if (appEnv !== 'test' && (!telegramApiId || !telegramApiHash)) {
    throw new Error('Missing required Telegram API credentials');
  }

  setViteEnv({
    TG_APP_ENV: appEnv,
    TG_APP_MOCKED_CLIENT: appMockedClient,
    TG_APP_NAME: env.APP_NAME || '',
    TG_APP_TITLE: appTitle,
    TG_PUBLIC_URL: baseUrl,
    TG_CSP: csp,
    TG_APPLE_ICON: appleIcon,
    TG_MAIN_ICON: mainIcon,
    TG_MANIFEST: manifest,
    TG_RELEASE_DATETIME: String(Date.now()),
    TG_TELEGRAM_API_ID: telegramApiId,
    TG_TELEGRAM_API_HASH: telegramApiHash,
    TG_TEST_SESSION: env.TEST_SESSION || '',
    TG_IS_PACKAGED_ELECTRON: env.IS_PACKAGED_ELECTRON || '',
    TG_ELECTRON_HOST_URL: env.ELECTRON_HOST_URL || 'https://teamgram-a-host',
  });

  return {
    base: './',
    envPrefix: ['VITE_', 'TG_'],
    assetsInclude: ['**/*.tgs'],
    define: {
      APP_VERSION: JSON.stringify(APP_VERSION),
      APP_REVISION: JSON.stringify(HEAD || 'dev'),
      CHANGELOG_DATETIME: JSON.stringify(statSync(CHANGELOG_PATH, { throwIfNoEntry: false })?.mtime.getTime()),
      global: 'globalThis',
    },
    resolve: {
      tsconfigPaths: true,
      alias: [
        { find: /^path$/, replacement: 'path-browserify' },
        { find: /^os$/, replacement: 'os-browserify/browser' },
        ...(appMockedClient === '1' ? [{
          find: /^(?:\.\/client|(?:\.\.\/)*lib\/gramjs\/client)\/TelegramClient$/,
          replacement: resolve(DIR_NAME, 'src/lib/gramjs/client/MockClient.ts'),
        }] : []),
      ],
    },
    css: {
      postcss: {
        plugins: [autoprefixer()],
      },
      modules: {
        localsConvention: 'camelCase',
        generateScopedName: isProductionApp ? '[hash:base64:8]' : '[name]__[local]',
      },
    },
    server: {
      host: '0.0.0.0',
      port: 1234,
      strictPort: true,
      allowedHosts: true,
      headers: {
        'Content-Security-Policy': csp,
        'Service-Worker-Allowed': '/',
      },
      https: getHttpsConfig(httpsCertPath, httpsKeyPath),
      warmup: {
        clientFiles: isDevelopmentMode ? DEV_BUNDLE_WARMUP_CLIENT_FILES : [],
      },
    },
    build: {
      sourcemap: true,
      cssTarget: browserslistToEsbuild(),
      assetsInlineLimit: (filePath) => (IMAGE_ASSET_RE.test(filePath) ? false : undefined),
      rolldownOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/src/components/ui/')) {
              return 'shared-components';
            }
            return undefined;
          },
        },
      },
    },
    worker: {
      rolldownOptions: {
        output: {
          entryFileNames: '[name]-[hash].js',
        },
      },
    },
    plugins: [
      viteStaticCopy({ targets: WATCHED_STATIC_COPY_TARGETS }),
      viteStaticCopy({
        targets: UNWATCHED_STATIC_COPY_TARGETS,
        watch: {
          options: {
            ignored: '**/*',
          },
        },
      }),
      isDevelopmentMode && watchAndRun([
        {
          name: 'lang',
          watch: buildProjectPath('src/assets/localization/fallback.strings'),
          watchFile: (filePath) => Promise.resolve(isProjectFile(filePath, 'src/assets/localization/fallback.strings')),
          run: 'npm run lang:ts',
        },
        {
          name: 'gramjs',
          watch: buildProjectPath('src/lib/gramjs/tl/static'),
          watchFile: (filePath) => Promise.resolve(isPathInsideProjectDirectory(filePath, 'src/lib/gramjs/tl/static')),
          run: 'npm run gramjs:tl',
        },
      ]),
    ],
  };
});

function setViteEnv(env: Record<string, string>) {
  Object.entries(env).forEach(([key, value]) => {
    process.env[key] = value;
  });
}

function buildCsp(appEnv: string) {
  return `
  default-src 'self';
  connect-src 'self' ws://127.0.0.1:11443 wss://*.web.teamgram.net blob: http: https: ${appEnv === 'development' ? 'wss: ipc:' : ''};
  script-src 'self' 'wasm-unsafe-eval' http://127.0.0.1:1234/ https://teamgram.net https://teamgram.me/_websync_;
  worker-src 'self' blob:;
  style-src 'self' 'unsafe-inline';
  font-src 'self' data:;
  img-src 'self' data: blob: https://ss3.4sqi.net/img/categories_v2/;
  media-src 'self' blob: data:;
  object-src 'none';
  frame-src http: https:
    bitkeep: bnc: bybitapp: echooo: imtokenv2: mytonwallet-tc:
    nicegram-tc: safepal-tc: tonkeeper-pro-tc: tonkeeper-tc:;
  base-uri 'none';
  form-action 'none';`
    .replace(/\s+/g, ' ').trim();
}

function buildProjectPath(projectPath: string) {
  return normalizePath(resolve(DIR_NAME, projectPath));
}

function isProjectFile(filePath: string, projectPath: string) {
  return normalizePath(filePath) === buildProjectPath(projectPath);
}

function isPathInsideProjectDirectory(filePath: string, projectPath: string) {
  return normalizePath(filePath).startsWith(`${buildProjectPath(projectPath)}/`);
}

function getHttpsConfig(httpsCertPath: string, httpsKeyPath: string) {
  if (!httpsCertPath || !httpsKeyPath) return undefined;

  return {
    cert: readFileSync(httpsCertPath),
    key: readFileSync(httpsKeyPath),
  };
}
