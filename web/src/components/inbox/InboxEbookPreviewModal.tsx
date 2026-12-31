import { useMemo } from 'react';
import { inboxApi } from '../../lib/api/inbox';
import { getInboxPreviewEbookPath } from '../../lib/inbox-helpers';
import type { InboxStagedItem } from '../../types/api';
import { EbookPreviewModal } from '../shared/EbookPreviewModal';

export interface InboxEbookPreviewModalProps {
  item: InboxStagedItem;
  onClose: () => void;
}

export function InboxEbookPreviewModal({ item, onClose }: InboxEbookPreviewModalProps) {
  const ebookPath = getInboxPreviewEbookPath(item);
  const displayTitle = item.title.trim() || item.sourceRelativePath;
  const filename = useMemo(() => {
    if (item.ebook?.filename) return item.ebook.filename;
    if (!ebookPath) return 'preview.epub';
    const parts = ebookPath.split(/[\\/]/);
    return parts[parts.length - 1] || 'preview.epub';
  }, [ebookPath, item.ebook?.filename]);

  return (
    <EbookPreviewModal
      title={displayTitle}
      filename={filename}
      ebookUrl={ebookPath ? inboxApi.getInboxEbookUrl(ebookPath) : null}
      emptyMessage="No EPUB file available to preview for this inbox item."
      onClose={onClose}
    />
  );
}
