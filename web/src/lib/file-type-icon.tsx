import {
  File,
  FileAudio,
  FileCode,
  FileImage,
  FileJson,
  FileText,
  type LucideIcon,
} from 'lucide-react';

export type LibraryFileIconKey = 'audio' | 'image' | 'json' | 'metadata' | 'document' | 'unknown';

export interface LibraryFileIconSpec {
  iconKey: LibraryFileIconKey;
  Icon: LucideIcon;
  colorClass: string;
  mutedColorClass: string;
}

const AUDIO_SPEC: LibraryFileIconSpec = {
  iconKey: 'audio',
  Icon: FileAudio,
  colorClass: 'text-amber-300/80',
  mutedColorClass: 'text-stone-500',
};

const IMAGE_SPEC: LibraryFileIconSpec = {
  iconKey: 'image',
  Icon: FileImage,
  colorClass: 'text-stone-400',
  mutedColorClass: 'text-stone-500',
};

const JSON_METADATA_SPEC: LibraryFileIconSpec = {
  iconKey: 'json',
  Icon: FileJson,
  colorClass: 'text-stone-400',
  mutedColorClass: 'text-stone-500',
};

const METADATA_SPEC: LibraryFileIconSpec = {
  iconKey: 'metadata',
  Icon: FileCode,
  colorClass: 'text-stone-400',
  mutedColorClass: 'text-stone-500',
};

const DOCUMENT_SPEC: LibraryFileIconSpec = {
  iconKey: 'document',
  Icon: FileText,
  colorClass: 'text-stone-400',
  mutedColorClass: 'text-stone-500',
};

const UNKNOWN_SPEC: LibraryFileIconSpec = {
  iconKey: 'unknown',
  Icon: File,
  colorClass: 'text-stone-400',
  mutedColorClass: 'text-stone-500',
};

/**
 * Resolves the icon component and per-type color classes for a library file row.
 */
export function getLibraryFileIconSpec(
  fileType: string,
  filename?: string
): LibraryFileIconSpec {
  switch (fileType) {
    case 'audio':
      return AUDIO_SPEC;
    case 'image':
      return IMAGE_SPEC;
    case 'metadata':
      return filename?.toLowerCase().endsWith('.json') ? JSON_METADATA_SPEC : METADATA_SPEC;
    case 'document':
      return DOCUMENT_SPEC;
    default:
      return UNKNOWN_SPEC;
  }
}

export function LibraryFileTypeIcon({
  fileType,
  filename,
  muted = false,
  className = 'mt-0.5 h-3.5 w-3.5 shrink-0',
}: {
  fileType: string;
  filename?: string;
  muted?: boolean;
  className?: string;
}) {
  const spec = getLibraryFileIconSpec(fileType, filename);
  const Icon = spec.Icon;
  const tone = muted ? spec.mutedColorClass : spec.colorClass;
  return <Icon aria-hidden="true" className={`${className} ${tone}`} />;
}
