import type { BookSummary } from '../../types/api';

export interface BookSelectionProps {
  selectedIds: Set<string>;
  selectionMode: boolean;
  onToggleSelect: (book: BookSummary, orderedBooks: BookSummary[], shiftKey: boolean) => void;
  onToggleSelectionMode?: () => void;
  onVisibleBooksChange: (books: BookSummary[]) => void;
}
