import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import {
  type CSSProperties,
  type HTMLAttributes,
  memo,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';

export { arrayMove };

const SORTABLE_TRANSITION = {
  duration: 150,
  easing: 'cubic-bezier(0.2, 0, 0, 1)',
} as const;

const SORTABLE_AUTO_SCROLL = {
  threshold: { x: 0, y: 0.15 },
  acceleration: 15,
} as const;

export interface SortableListContextProps {
  items: readonly string[];
  disabled?: boolean;
  onReorder: (fromIndex: number, toIndex: number) => void;
  /** Optional callback notified whenever drag active state changes (e.g. to guard modal Escape). */
  onDragActiveChange?: (active: boolean, activeId: string | null) => void;
  /** Optional drag overlay renderer — keeps actively dragged rows visible in virtualized lists. */
  renderDragOverlay?: (activeId: string) => ReactNode;
  children: ReactNode;
}

/**
 * Shared vertical sortable context built on `@dnd-kit`.
 * Uses PointerSensor (works for mouse + touch on `touch-none` drag handles) and KeyboardSensor.
 */
export function SortableListContext({
  items,
  disabled = false,
  onReorder,
  onDragActiveChange,
  renderDragOverlay,
  children,
}: SortableListContextProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const onDragActiveChangeRef = useRef(onDragActiveChange);
  onDragActiveChangeRef.current = onDragActiveChange;

  // Keep a stable item-id array reference across drag frames unless ids actually change.
  const itemsKey = items.join('\0');
  const stableItems = useMemo(() => [...items], [itemsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const id = String(event.active.id);
    setActiveId(id);
    onDragActiveChangeRef.current?.(true, id);
  }, []);

  const handleDragCancel = useCallback(() => {
    setActiveId(null);
    onDragActiveChangeRef.current?.(false, null);
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveId(null);
      onDragActiveChangeRef.current?.(false, null);
      if (disabled) return;
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const currentItems = itemsRef.current;
      const oldIndex = currentItems.indexOf(String(active.id));
      const newIndex = currentItems.indexOf(String(over.id));
      if (oldIndex === -1 || newIndex === -1 || oldIndex === newIndex) return;
      onReorderRef.current(oldIndex, newIndex);
    },
    [disabled]
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      autoScroll={SORTABLE_AUTO_SCROLL}
      onDragStart={handleDragStart}
      onDragCancel={handleDragCancel}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={stableItems}
        strategy={verticalListSortingStrategy}
        disabled={disabled}
      >
        {children}
      </SortableContext>
      {renderDragOverlay ? (
        <DragOverlay>{activeId ? renderDragOverlay(activeId) : null}</DragOverlay>
      ) : null}
    </DndContext>
  );
}

export interface UseSortableRowResult {
  setNodeRef: (node: HTMLElement | null) => void;
  setActivatorNodeRef: (node: HTMLElement | null) => void;
  handleProps: HTMLAttributes<HTMLButtonElement>;
  style: CSSProperties;
  isDragging: boolean;
}

export function useSortableRow(id: string, disabled = false): UseSortableRowResult {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id,
    disabled,
    transition: SORTABLE_TRANSITION,
  });

  // Lock to vertical translate3d (no scaleX/scaleY re-rasterization or horizontal overflow),
  // disable CSS transition on the actively dragged row so it tracks the pointer 1:1,
  // and promote to a GPU compositor layer while moving.
  const verticalTransform = transform ? { ...transform, x: 0 } : null;
  const style: CSSProperties = {
    transform: CSS.Translate.toString(verticalTransform),
    transition: isDragging ? 'none' : transition,
    willChange: isDragging || transform ? 'transform' : undefined,
    zIndex: isDragging ? 20 : undefined,
    position: isDragging ? 'relative' : undefined,
  };

  const handleProps: HTMLAttributes<HTMLButtonElement> = {
    ...attributes,
    ...listeners,
  };

  return {
    setNodeRef,
    setActivatorNodeRef,
    handleProps,
    style,
    isDragging,
  };
}

export function SortableRow({
  id,
  disabled = false,
  children,
}: {
  id: string;
  disabled?: boolean;
  children: (row: UseSortableRowResult) => ReactNode;
}) {
  const row = useSortableRow(id, disabled);
  return <>{children(row)}</>;
}

export interface SortableDragHandleProps {
  label: string;
  disabled?: boolean;
  activatorRef: (node: HTMLElement | null) => void;
  handleProps: HTMLAttributes<HTMLButtonElement>;
  className?: string;
}

export const SortableDragHandle = memo(function SortableDragHandle({
  label,
  disabled = false,
  activatorRef,
  handleProps,
  className = '',
}: SortableDragHandleProps) {
  return (
    <button
      ref={activatorRef}
      type="button"
      disabled={disabled}
      title={disabled ? undefined : 'Drag to reorder'}
      aria-label={label}
      {...handleProps}
      className={`inline-flex min-h-[36px] min-w-[36px] shrink-0 cursor-grab touch-none select-none items-center justify-center rounded p-1.5 text-stone-500 transition-colors hover:text-stone-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-35 sm:min-h-0 sm:min-w-0 sm:p-1 ${className}`}
    >
      <GripVertical className="h-4 w-4" aria-hidden="true" />
    </button>
  );
});
