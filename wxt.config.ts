import { defineConfig } from 'wxt';
import type { Plugin } from 'vite';
import { execFileSync } from 'node:child_process';
import { sectionedGenerationEnabled as resolveSectionedGenerationEnabled } from './src/build/features';

const isE2eBuild = process.env.CANONSHIFTER_E2E === '1';
const isPaidE2eBuild = isE2eBuild && process.env.CANONSHIFTER_PAID_E2E === '1';
const sectionedGenerationEnabled = resolveSectionedGenerationEnabled(process.env);
const evidenceFixturesEnabled = process.env.CANONSHIFTER_EVIDENCE_FIXTURES === '1';
const localFixturesEnabled = isE2eBuild || evidenceFixturesEnabled;
const buildCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

export default defineConfig({
  outDir: isPaidE2eBuild ? '.output/paid-e2e' : isE2eBuild ? '.output/e2e' : evidenceFixturesEnabled ? '.output/evidence-lab' : '.output',
  manifestVersion: 3,
  modules: ['@wxt-dev/module-vue'],
  manifest: {
    name: 'CanonShifter',
    description: 'Reader-controlled local AI transformations for supported online stories.',
    permissions: ['storage', 'unlimitedStorage', 'scripting'],
    host_permissions: [
      'https://archiveofourown.org/*',
      ...(localFixturesEnabled ? ['http://127.0.0.1/*'] : []),
      ...(isE2eBuild ? ['https://www.literotica.com/*', 'https://classic.literotica.com/*'] : []),
      ...(isPaidE2eBuild ? ['https://nano-gpt.com/*'] : [])
    ],
    optional_host_permissions: [
      'https://www.fanfiction.net/*',
      'https://m.fanfiction.net/*',
      'https://www.literotica.com/*',
      'https://classic.literotica.com/*',
      'https://*/*',
      'http://localhost/*',
      'http://127.0.0.1/*'
    ],
    incognito: 'not_allowed',
    // Firefox's temporary-add-on test path does not consistently grant MV3
    // host permissions on ESR. This test-only manifest flag makes the local
    // fixture behave like an accepted install permission prompt.
    ...(isE2eBuild ? { granted_host_permissions: true } : {}),
    action: {
      default_title: 'CanonShifter'
    },
    browser_specific_settings: {
      gecko: {
        id: 'canonshifter@example.invalid',
        strict_min_version: '140.0',
        data_collection_permissions: {
          required: ['authenticationInfo', 'websiteContent']
        }
      }
    }
  },
  hooks: {
    'build:manifestGenerated': (_wxt, manifest) => {
      if (isE2eBuild) return;
      manifest.host_permissions = manifest.host_permissions?.filter((pattern: string) => ![
        'https://www.fanfiction.net/',
        'https://m.fanfiction.net/',
        'https://www.literotica.com/',
        'https://classic.literotica.com/'
      ].some((origin) => pattern.startsWith(origin)));
    }
  },
  vite: () => ({
    define: {
      __CANONSHIFTER_E2E__: JSON.stringify(isE2eBuild),
      __CANONSHIFTER_EVIDENCE_FIXTURES__: JSON.stringify(evidenceFixturesEnabled),
      __CANONSHIFTER_SECTIONED_GENERATION__: JSON.stringify(sectionedGenerationEnabled)
    },
    plugins: [bundleInventory()]
  })
});

function bundleInventory(): Plugin {
  return {
    name: 'canonshifter-bundle-inventory',
    generateBundle(_options, bundle) {
      const packages = new Set<string>();
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;
        for (const moduleId of Object.keys(output.modules)) {
          const marker = '/node_modules/';
          const index = moduleId.lastIndexOf(marker);
          if (index < 0) continue;
          const segments = moduleId.slice(index + marker.length).split('/');
          packages.add(segments[0]?.startsWith('@') ? `${segments[0]}/${segments[1]}` : segments[0]);
        }
      }
      this.emitFile({
        type: 'asset',
        fileName: 'canonshifter-bundled-packages.json',
        source: `${JSON.stringify({ schemaVersion: 1, packages: [...packages].sort() }, null, 2)}\n`
      });
      this.emitFile({
        type: 'asset',
        fileName: 'canonshifter-build.json',
        source: `${JSON.stringify({ schemaVersion: 1, sectionedGenerationEnabled, evidenceFixturesEnabled, buildCommit }, null, 2)}\n`
      });
    }
  };
}
