import { describe, expect, it } from 'vitest';
import { productionAdapterRegistry } from '../src/adapters/registry';

describe('Source adapter registry', () => {
  it('owns the compiled production Source manifests and capability declarations', () => {
    expect([...productionAdapterRegistry.keys()]).toEqual(['ao3', 'fanfiction-net', 'literotica']);
    expect(productionAdapterRegistry.get('ao3')?.manifest).toMatchObject({
      sourceId: 'ao3',
      required: true,
      capabilities: {
        workAcquisition: true,
        tagContext: true,
        entireWorkExport: true,
        structuredAuthorNotes: true,
        fixedImages: true
      }
    });
    expect(productionAdapterRegistry.get('fanfiction-net')?.manifest).toEqual({
      sourceId: 'fanfiction-net',
      displayName: 'FanFiction.net',
      required: false,
      permissionPatterns: ['https://www.fanfiction.net/*', 'https://m.fanfiction.net/*'],
      pageFamilies: [
        {
          pageFamilyId: 'fanfiction-net-desktop',
          permissionPatterns: ['https://www.fanfiction.net/*']
        },
        {
          pageFamilyId: 'fanfiction-net-mobile',
          permissionPatterns: ['https://m.fanfiction.net/*']
        }
      ],
      capabilities: {
        workAcquisition: true,
        tagContext: true,
        entireWorkExport: true,
        structuredAuthorNotes: false,
        fixedImages: false
      }
    });
    expect(productionAdapterRegistry.get('literotica')?.manifest).toEqual({
      sourceId: 'literotica',
      displayName: 'Literotica',
      required: false,
      permissionPatterns: ['https://www.literotica.com/*', 'https://classic.literotica.com/*'],
      pageFamilies: [
        {
          pageFamilyId: 'literotica-current',
          permissionPatterns: ['https://www.literotica.com/*']
        },
        {
          pageFamilyId: 'literotica-classic',
          permissionPatterns: ['https://classic.literotica.com/*']
        }
      ],
      capabilities: {
        workAcquisition: true,
        tagContext: true,
        entireWorkExport: true,
        structuredAuthorNotes: true,
        fixedImages: true
      }
    });
  });
});
