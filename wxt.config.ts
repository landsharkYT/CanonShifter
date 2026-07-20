import { defineConfig } from 'wxt';

const isE2eBuild = process.env.CANONSHIFTER_E2E === '1';

export default defineConfig({
  manifestVersion: 3,
  modules: ['@wxt-dev/module-vue'],
  manifest: {
    name: 'CanonShifter',
    description: 'Reader-controlled local AI transformations for supported AO3 works.',
    permissions: ['storage'],
    host_permissions: [
      'https://archiveofourown.org/*',
      ...(isE2eBuild ? ['http://127.0.0.1/*'] : [])
    ],
    optional_host_permissions: ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'],
    incognito: 'not_allowed',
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
  vite: () => ({
    define: { __CANONSHIFTER_E2E__: JSON.stringify(isE2eBuild) }
  })
});
