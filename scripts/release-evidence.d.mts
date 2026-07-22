export function validateEvidenceReport(report: unknown, schema: unknown): string[];
export function createEvidenceDraft(outputPath?: string, overwrite?: boolean): Promise<string>;
export function localEvidenceErrors(report: Record<string, unknown>, reportPath?: string): Promise<string[]>;
