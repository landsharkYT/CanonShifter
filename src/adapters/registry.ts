import type { SourceAdapterRegistryEntry, SourceIdentity } from './types';

const ao3: SourceAdapterRegistryEntry = {
  manifest: {
    sourceId: 'ao3',
    displayName: 'Archive of Our Own',
    required: true,
    permissionPatterns: ['https://archiveofourown.org/*'],
    capabilities: {
      workAcquisition: true,
      tagContext: true,
      entireWorkExport: true,
      structuredAuthorNotes: true,
      fixedImages: true
    }
  }
};

const fanfictionNet: SourceAdapterRegistryEntry = {
  manifest: {
    sourceId: 'fanfiction-net',
    displayName: 'FanFiction.net',
    required: false,
    permissionPatterns: ['https://www.fanfiction.net/*'],
    capabilities: {
      workAcquisition: true,
      tagContext: true,
      entireWorkExport: true,
      structuredAuthorNotes: false,
      fixedImages: false
    }
  }
};

export const productionAdapterRegistry = new Map<SourceIdentity, SourceAdapterRegistryEntry>([
  ['ao3', ao3],
  ['fanfiction-net', fanfictionNet]
]);

export function sourceManifest(sourceId: SourceIdentity): SourceAdapterRegistryEntry['manifest'] | undefined {
  return productionAdapterRegistry.get(sourceId)?.manifest;
}
