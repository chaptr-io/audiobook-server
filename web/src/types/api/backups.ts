import type { components } from '../api.generated';

export type BackupDbCategorySummary = components['schemas']['BackupDbCategorySummary'];
export type BackupDbCategoryId = BackupDbCategorySummary['id'];
export type BackupArchiveBreakdown = components['schemas']['BackupArchiveBreakdown'];
export type LiveBackupBreakdown = components['schemas']['LiveBackupBreakdown'];
export type BackupManifest = components['schemas']['BackupManifest'];
export type BackupTrigger = BackupManifest['trigger'];
export type BackupItem = components['schemas']['BackupItem'];
