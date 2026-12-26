import fs from 'fs';
import path from 'path';
import { createRequire } from 'node:module';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { defineConfig, type Plugin, type UserConfig } from 'vite-plus';
import react from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import reactCompiler from 'babel-plugin-react-compiler';

function createJsToTsResolvePlugin(): Plugin {
  const srcDir = path.resolve(process.cwd(), 'src');

  return {
    name: 'spaceautobattler:resolve-relative-js-to-ts',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!importer) return null;
      if (!source) return null;

      if (!(source.startsWith('./') || source.startsWith('../'))) return null;
      if (!source.endsWith('.js')) return null;
      if (source.includes('?') || source.includes('#')) return null;

      const importerPath = importer.split('?')[0];
      if (!importerPath) return null;
      if (!importerPath.startsWith(srcDir)) return null;
      if (importerPath.includes(`${path.sep}node_modules${path.sep}`)) return null;

      const absJsPath = path.resolve(path.dirname(importerPath), source);
      const absTsxPath = absJsPath.replace(/\.js$/, '.tsx');
      if (fs.existsSync(absTsxPath)) return absTsxPath;

      const absTsPath = absJsPath.replace(/\.js$/, '.ts');
      if (fs.existsSync(absTsPath)) return absTsPath;

      return null;
    },
  };
}

function createGlslRawPlugin(): Plugin {
  return {
    name: 'spaceautobattler:glsl-as-string',
    enforce: 'pre',
    load(id) {
      const filePath = id.split('?')[0];
      if (!filePath) return null;
      if (!filePath.endsWith('.glsl')) return null;

      const source = fs.readFileSync(filePath, 'utf8');
      return `export default ${JSON.stringify(source)};`;
    },
  };
}

function createOutputConfig(isProd: boolean): UserConfig['build'] {
  return {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: !isProd,
    rolldownOptions: {
      input: {
        index: path.resolve(process.cwd(), 'index.html'),
        spaceautobattler: path.resolve(process.cwd(), 'spaceautobattler.html'),
      },
      output: {
        entryFileNames: isProd ? '[name].[hash].js' : '[name].js',
        chunkFileNames: isProd ? '[name].[hash].js' : '[name].js',
        assetFileNames: (assetInfo) => {
          const name = assetInfo.name ?? '';
          const ext = path.extname(name).toLowerCase();

          // Self-hosted glTF decoders must keep stable, unhashed filenames because the
          // loaders fetch them by fixed name from the derived `decoders/` directory.
          if (/^(draco_|basis_transcoder)/.test(name)) return `decoders/${name}`;

          if (ext === '.css') {
            return isProd ? 'styles/[name].[hash][extname]' : 'styles/[name][extname]';
          }

          if (ext === '.wasm') {
            return isProd ? 'wasm/[name].[hash][extname]' : 'wasm/[name][extname]';
          }

          if (ext === '.glb' || ext === '.gltf' || ext === '.bin') {
            return isProd ? 'models/[name].[hash][extname]' : 'models/[name][extname]';
          }

          if (
            ext === '.png' ||
            ext === '.jpg' ||
            ext === '.jpeg' ||
            ext === '.webp' ||
            ext === '.gif' ||
            ext === '.svg'
          ) {
            return isProd
              ? 'assets/images/[name].[hash][extname]'
              : 'assets/images/[name][extname]';
          }

          return isProd ? 'assets/[name].[hash][extname]' : 'assets/[name][extname]';
        },
        codeSplitting: {
          groups: [
            {
              name: 'rapier',
              test: /[/\\]node_modules[/\\](?:@dimforge[/\\]rapier3d-compat|[^/\\]*rapier3d-compat)[/\\]/,
              priority: 50,
            },
            {
              name: 'react',
              test: /[/\\]node_modules[/\\](?:react|react-dom|scheduler)[/\\]/,
              priority: 45,
              includeDependenciesRecursively: false,
            },
            {
              name: 'three',
              test: /[/\\]node_modules[/\\]three[/\\]/,
              priority: 40,
              includeDependenciesRecursively: false,
            },
            {
              name: 'r3f',
              test: /[/\\]node_modules[/\\](?:@react-three[/\\]|three-stdlib[/\\]|its-fine[/\\]|react-reconciler[/\\]|suspend-react[/\\]|@react-spring[/\\]|troika-[^/\\]*[/\\]|camera-controls[/\\]|maath[/\\]|meshline[/\\])/,
              priority: 30,
              includeDependenciesRecursively: false,
            },
            {
              name: 'postprocessing',
              test: /[/\\]node_modules[/\\](?:postprocessing|n8ao)[/\\]/,
              priority: 25,
              includeDependenciesRecursively: false,
            },
            {
              name: 'simulation',
              test: /[/\\]src[/\\]game[/\\]/,
              priority: 20,
              includeDependenciesRecursively: false,
            },
            {
              name: 'vendors',
              test: /[/\\]node_modules[/\\]/,
              priority: 10,
            },
          ],
        },
      },
    },
  };
}

const gzipAsync = promisify(gzip);
const brotliCompressAsync = promisify(brotliCompress);

function createPrecompressPlugin(): Plugin {
  const compressibleFilePattern = /\.(js|mjs|css|html|svg|wasm|glb|gltf|bin)$/i;
  const sizeThreshold = 10 * 1024;

  async function collectFiles(dir: string): Promise<string[]> {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    const nested = await Promise.all(
      entries.map((entry) => {
        const entryPath = path.join(dir, entry.name);
        if (entry.isDirectory()) return collectFiles(entryPath);
        return Promise.resolve(entry.isFile() ? [entryPath] : []);
      }),
    );

    return nested.flat();
  }

  return {
    name: 'spaceautobattler:precompress-assets',
    apply: 'build',
    enforce: 'post',
    async closeBundle() {
      const distDir = path.resolve(projectRoot, 'dist');
      if (!fs.existsSync(distDir)) return;

      const files = await collectFiles(distDir);
      await Promise.all(
        files
          .filter((file) => compressibleFilePattern.test(file))
          .map(async (file) => {
            const source = await fs.promises.readFile(file);
            if (source.byteLength < sizeThreshold) return;

            const [gzipped, brotlied] = await Promise.all([
              gzipAsync(source),
              brotliCompressAsync(source, {
                params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY },
              }),
            ]);

            await Promise.all([
              fs.promises.writeFile(`${file}.gz`, gzipped),
              fs.promises.writeFile(`${file}.br`, brotlied),
            ]);
          }),
      );
    },
  };
}

const sharedIgnorePatterns = [
  'node_modules/**',
  'dist/**',
  'coverage/**',
  '.cache/**',
  'test-output/**',
  'playwright-report/**',
  'tmp/**',
  '.vite-hooks/**',
  'src/types/**/*.d.ts',
];

const fmtConfig: UserConfig['fmt'] = {
  printWidth: 100,
  tabWidth: 2,
  useTabs: false,
  semi: true,
  singleQuote: true,
  trailingComma: 'all',
  bracketSpacing: true,
  arrowParens: 'always',
  sortPackageJson: false,
  ignorePatterns: [
    'node_modules',
    'dist',
    'coverage',
    '.cache',
    '.serena',
    '.vscode',
    'test-output',
    'playwright-report',
    'tmp',
    '.vite-hooks',
    '*.code-workspace',
    '*.min.js',
    '*.bundle.js',
    'temp-lint-main.json',
  ],
};

const lintConfig: UserConfig['lint'] = {
  plugins: ['oxc', 'typescript', 'unicorn', 'react'],
  categories: {
    correctness: 'warn',
  },
  env: {
    builtin: true,
  },
  ignorePatterns: sharedIgnorePatterns,
  options: {
    typeAware: true,
    typeCheck: true,
  },
  overrides: [
    {
      files: ['**/*.{ts,tsx,mts,cts}'],
      rules: {
        'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
        'no-redeclare': 'off',
        '@typescript-eslint/no-explicit-any': 'warn',
        '@typescript-eslint/no-require-imports': 'off',
      },
    },
    {
      files: ['src/renderer/**', 'src/worker/**'],
      env: { browser: true, worker: true },
    },
    {
      files: ['scripts/**'],
      env: { node: true },
      rules: {
        '@typescript-eslint/no-require-imports': 'off',
      },
    },
    {
      files: ['test/**/*.{ts,tsx,js,jsx}'],
      env: { node: true, vitest: true },
      rules: {
        '@typescript-eslint/no-explicit-any': 'off',
        'no-case-declarations': 'off',
        'no-empty': 'off',
        'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
        'no-redeclare': 'off',
      },
    },
  ],
};

const stagedConfig: UserConfig['staged'] = {
  'src/**/*.{ts,tsx,js,jsx,css}': ['vp fmt', 'vp lint --fix'],
  'test/**/*.{ts,tsx,js,jsx}': ['vp fmt'],
  '*.{ts,tsx,js,jsx,mjs,cjs}': ['vp fmt'],
  '**/*.json': ['vp fmt'],
  '**/*.md': ['vp fmt'],
};

const normalizeSlashes = (value: string): string => value.replace(/\\/g, '/');
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isWithinPath = (filePath: string, targetPath: string): boolean =>
  filePath === targetPath || filePath.startsWith(`${targetPath}/`);

const projectRoot = process.cwd();
const rootRequire = createRequire(import.meta.url);
const dreiDir = path.dirname(rootRequire.resolve('@react-three/drei/package.json'));
const dreiRequire = createRequire(path.join(dreiDir, 'package.json'));
const resolvePkgModuleEntry = (pkgName: string, req = rootRequire): string => {
  const pkgJsonPath = req.resolve(`${pkgName}/package.json`);
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as {
    module?: string;
    main?: string;
  };
  return path.resolve(path.dirname(pkgJsonPath), pkgJson.module ?? pkgJson.main ?? 'index.js');
};
const maathDir = path.dirname(dreiRequire.resolve('maath/package.json'));
const srcDir = normalizeSlashes(path.resolve(projectRoot, 'src'));
const hooksDir = `${srcDir}/hooks`;
const isBuildCommand = process.argv.includes('build');
const isDevelopmentBuild = process.argv.some(
  (value, index, values) => value === '--mode' && values[index + 1] === 'development',
);
const isProdBuild = isBuildCommand && !isDevelopmentBuild;

const defaultExcluded = [
  normalizeSlashes(path.resolve(srcDir, 'renderer')),
  normalizeSlashes(path.resolve(srcDir, 'components', 'ship')),
];

const envExcludes = (process.env.REACT_COMPILER_EXCLUDE ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
  .map((relative) => normalizeSlashes(path.resolve(projectRoot, relative)));

const envIncludes = (process.env.REACT_COMPILER_INCLUDE ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean)
  .map((relative) => normalizeSlashes(path.resolve(projectRoot, relative)));

const excludedPaths = envExcludes.length > 0 ? envExcludes : defaultExcluded;
const includedPaths = envIncludes.length > 0 ? envIncludes : null;

const shouldApplyReactCompiler = (id: string): boolean => {
  const cleanId = normalizeSlashes(id.split('?')[0] ?? '');
  if (!cleanId) return false;
  if (!isWithinPath(cleanId, srcDir)) return false;
  if (!cleanId.endsWith('.ts') && !cleanId.endsWith('.tsx')) return false;

  if (includedPaths) {
    return includedPaths.some((includedPath) => isWithinPath(cleanId, includedPath));
  }

  if (excludedPaths.some((excludedPath) => isWithinPath(cleanId, excludedPath))) {
    return false;
  }

  // Only React TSX components and React hook `.ts` modules under `src/hooks/` use
  // React Compiler; skip pure-TS simulation, worker, data, config, and utility files.
  if (cleanId.endsWith('.tsx')) return true;
  return isWithinPath(cleanId, hooksDir) && path.posix.basename(cleanId).startsWith('use');
};

const babelInclude = includedPaths
  ? new RegExp(`^${escapeRegExp(srcDir)}/.*\\.(?:ts|tsx)(?:$|\\?)`)
  : [
      new RegExp(`^${escapeRegExp(srcDir)}/.*\\.tsx(?:$|\\?)`),
      new RegExp(`^${escapeRegExp(hooksDir)}/use[^/]*\\.ts(?:$|\\?)`),
    ];

const babelExclude = includedPaths
  ? [/[/\\]node_modules[/\\]/]
  : [
      /[/\\]node_modules[/\\]/,
      ...excludedPaths.map((excludedPath) => new RegExp(`^${escapeRegExp(excludedPath)}(?:/|$)`)),
    ];

const vitestDebugBench = Boolean(process.env.VITEST_DEBUG_BENCH);

// SharedArrayBuffer requires the page to be cross-origin isolated. Send COOP/COEP on
// both the dev server and the preview server so `crossOriginIsolated === true` locally.
// GitHub Pages cannot set custom headers, so production stays on the transfer-buffer
// fallback; see docs/compression.md.
const crossOriginHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

const babelPlugin = await babel({
  include: babelInclude,
  exclude: babelExclude,
  plugins: [[reactCompiler, { compilationMode: 'annotation', sources: shouldApplyReactCompiler }]],
});

export default defineConfig({
  fmt: fmtConfig,
  lint: lintConfig,
  staged: stagedConfig,
  base: './',
  assetsInclude: ['**/*.glb', '**/*.gltf', '**/*.bin', '**/*.wasm', '**/*.glsl', '**/*.ktx2'],
  plugins: [
    createJsToTsResolvePlugin(),
    createGlslRawPlugin(),
    react(),
    babelPlugin,
    createPrecompressPlugin(),
  ],
  resolve: {
    dedupe: ['three'],
  },
  define: {
    __VITEST_DEBUG_BENCH__: JSON.stringify(vitestDebugBench),
    'process.env.VITEST_DEBUG_BENCH': JSON.stringify(vitestDebugBench),
    ...(isDevelopmentBuild ? { 'import.meta.env.DEV': 'true' } : {}),
  },
  test: {
    exclude: ['test/playwright/**'],
    setupFiles: path.resolve(projectRoot, 'test/vitest/setupTests.ts'),
    globals: true,
    watch: false,
    testTimeout: 20000,
    pool: 'threads',
    server: {
      deps: {
        // Inline @react-three/drei and its CJS-main/ESM-module transitive deps so their
        // imports resolve through Vitest's ESM aliases instead of Node's CJS loader
        // (`require('three')` -> `THREE_CJS_DEPRECATED`).
        inline: [
          /@react-three[+/]drei/,
          /\b(?:maath|troika-three-text|troika-three-utils|three-mesh-bvh|meshline)\b/,
        ],
      },
    },
    alias: [
      {
        find: '@react-three/fiber',
        replacement: resolvePkgModuleEntry('@react-three/fiber'),
      },
      {
        find: '@react-three/drei',
        replacement: resolvePkgModuleEntry('@react-three/drei'),
      },
      {
        find: /^maath$/,
        replacement: path.join(maathDir, 'dist', 'maath.esm.js'),
      },
      {
        find: /^maath\/([^/]+)$/,
        replacement: path.join(maathDir, '$1', 'dist', 'maath-$1.esm.js'),
      },
      {
        find: 'troika-three-text',
        replacement: resolvePkgModuleEntry('troika-three-text', dreiRequire),
      },
      {
        find: 'troika-three-utils',
        replacement: resolvePkgModuleEntry(
          'troika-three-utils',
          createRequire(dreiRequire.resolve('troika-three-text/package.json')),
        ),
      },
      {
        find: 'three-mesh-bvh',
        replacement: resolvePkgModuleEntry('three-mesh-bvh', dreiRequire),
      },
      {
        find: 'meshline',
        replacement: resolvePkgModuleEntry('meshline', dreiRequire),
      },
    ],
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['test/**/*.{spec,test}.ts'],
          exclude: ['test/playwright/**'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          include: ['test/**/*.{spec,test}.tsx'],
          exclude: ['test/playwright/**'],
          environment: 'happy-dom',
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
    },
  },
  server: {
    port: 8080,
    strictPort: true,
    headers: crossOriginHeaders,
  },
  preview: {
    port: 8080,
    strictPort: true,
    headers: crossOriginHeaders,
  },
  worker: {
    format: 'es',
    rollupOptions: {
      output: {
        entryFileNames: isProdBuild ? 'workers/[name].[hash].js' : 'workers/[name].js',
        chunkFileNames: isProdBuild ? 'workers/[name].[hash].js' : 'workers/[name].js',
      },
    },
  },
  build: createOutputConfig(isProdBuild),
});
