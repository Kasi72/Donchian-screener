export interface ArchiveAuditFile {
  name: string;
  rows: number;
  invalidDateRows: number;
  invalidPriceOrVolumeRows: number;
  weekendRows: number;
  unorderedRows: number;
  duplicateDateRows: number;
  structuralErrorCount: number;
  missingColumns: string[];
  duplicateColumns: string[];
  renamedHeaders: string[];
  structuralErrors: Array<{ row: number; code: string }>;
  reasons: string[];
  status: "CLEAN" | "REVIEW_REQUIRED";
}

export interface ArchiveAuditReport {
  version: string;
  scope: string;
  filesScanned: number;
  filesClean: number;
  filesRequiringReview: number;
  totals: {
    rows: number;
    invalidDateRows: number;
    invalidPriceOrVolumeRows: number;
    weekendRows: number;
    unorderedRows: number;
    duplicateDateRows: number;
    structuralErrors: number;
  };
  files: ArchiveAuditFile[];
}

export function auditArchive(directory: string): ArchiveAuditReport;
