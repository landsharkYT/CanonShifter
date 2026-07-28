import type { PageFamilyIdentity, SourceAdapterRegistryEntry, SourceIdentity } from './types';

const ao3: SourceAdapterRegistryEntry = {
  manifest: {
    sourceId: 'ao3',
    displayName: 'Archive of Our Own',
    required: true,
    permissionPatterns: ['https://archiveofourown.org/*'],
    pageFamilies: [{ pageFamilyId: 'ao3', permissionPatterns: ['https://archiveofourown.org/*'] }],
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
    permissionPatterns: ['https://www.fanfiction.net/*', 'https://m.fanfiction.net/*'],
    pageFamilies: [
      { pageFamilyId: 'fanfiction-net-desktop', permissionPatterns: ['https://www.fanfiction.net/*'] },
      { pageFamilyId: 'fanfiction-net-mobile', permissionPatterns: ['https://m.fanfiction.net/*'] }
    ],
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

export function sourcePageFamily(sourceId: SourceIdentity, pageFamilyId?: PageFamilyIdentity) {
  const manifest = sourceManifest(sourceId);
  if (!manifest) return undefined;
  const resolved = pageFamilyId ?? (sourceId === 'fanfiction-net' ? 'fanfiction-net-desktop' : sourceId);
  return manifest.pageFamilies.find((family) => family.pageFamilyId === resolved);
}
