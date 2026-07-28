import type { ExportNode, ExportSnapshot } from '../export/reading';
import type { TagContext } from '../tag-context';

export type SourceIdentity = 'ao3' | 'fanfiction-net' | 'literotica' | (string & {});
export type PageFamilyIdentity =
  | 'ao3'
  | 'fanfiction-net-desktop'
  | 'fanfiction-net-mobile'
  | 'literotica-current'
  | 'literotica-classic'
  | (string & {});

export interface WorkIdentity {
  sourceId: SourceIdentity;
  nativeWorkId: string;
}

export interface ChapterIdentity extends WorkIdentity {
  nativeChapterId: string;
}

export type StorySegment =
  | { kind: 'html'; html: string }
  | { kind: 'image'; src: string; alt: string };

export interface ExtractedChapter {
  chapterId: string;
  ordinal: number;
  title: string;
  sourceText: string;
  modelText: string;
  fingerprint: string;
  notes: string[];
  segments: StorySegment[];
  exportContent?: ExportNode[];
  beginningNotes?: ExportNode[];
  endNotes?: ExportNode[];
}

export interface EligiblePageExtraction {
  status: 'eligible';
  sourceId?: SourceIdentity;
  pageFamilyId?: PageFamilyIdentity;
  nativeWorkId?: string;
  /**
   * Storage/routing key. New sources prefix this legacy-compatible key with
   * their Source identity; the structured identity above remains authoritative.
   */
  workId: string;
  workTitle?: string;
  chapters: ExtractedChapter[];
  currentChapterId: string;
  entireWork: boolean;
  sourceText: string;
  modelText: string;
  fingerprint: string;
  notes: string[];
  segments: StorySegment[];
  exportSnapshot?: ExportSnapshot;
  tagContext?: TagContext;
}

export type PageExtraction =
  | { status: 'ineligible'; reason: string }
  | EligiblePageExtraction;

export type CapabilityAvailability =
  | { status: 'available' }
  | { status: 'unsupported' }
  | { status: 'unavailable'; reason: string };

export interface SourceManifest {
  sourceId: SourceIdentity;
  displayName: string;
  required: boolean;
  permissionPatterns: string[];
  pageFamilies: Array<{
    pageFamilyId: PageFamilyIdentity;
    permissionPatterns: string[];
  }>;
  capabilities: {
    workAcquisition: boolean;
    tagContext: boolean;
    entireWorkExport: boolean;
    structuredAuthorNotes: boolean;
    fixedImages: boolean;
  };
}

export interface SourceAdapterRegistryEntry {
  manifest: SourceManifest;
}
