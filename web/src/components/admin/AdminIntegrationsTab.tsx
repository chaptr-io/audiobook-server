import { Loader2, Star } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api';
import { SettingsPanel } from '../settings/SettingsPanel';
import { AudioIdentifySettingsSection } from './AudioIdentifySettingsSection';
import { AutoMatchSettingsSection } from './AutoMatchSettingsSection';
import { GoogleBooksSettingsSection } from './GoogleBooksSettingsSection';

export function AdminIntegrationsTab() {
  const [refreshingRatings, setRefreshingRatings] = useState<'missing' | 'all' | null>(null);
  const [ratingsError, setRatingsError] = useState<string | null>(null);
  const [openGoogleBooksCount, setOpenGoogleBooksCount] = useState(0);

  const handleRefreshRatings = async (onlyMissing: boolean) => {
    setRefreshingRatings(onlyMissing ? 'missing' : 'all');
    setRatingsError(null);
    try {
      await api.batchRefreshRatings({ onlyMissing });
    } catch (err) {
      setRatingsError(err instanceof Error ? err.message : 'Failed to start rating refresh');
    } finally {
      setRefreshingRatings(null);
    }
  };

  return (
    <div className="space-y-4">
      <SettingsPanel
        title="Book Ratings"
        summary="Pull latest ratings from providers"
        bodyClassName="p-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-medium text-stone-100">
              <Star className="h-4 w-4 shrink-0 fill-amber-400 text-amber-400" aria-hidden="true" />
              <span>Refresh provider ratings</span>
            </div>
            <p className="mt-0.5 text-xs text-stone-400">
              Tries Audible first (via ASIN), then falls back to Hardcover (if configured), Google
              Books, and Open Library (via ISBN) in order—stopping at the first rating found without
              modifying other metadata.
            </p>
            {ratingsError && <p className="mt-1.5 text-xs text-rose-400">{ratingsError}</p>}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={refreshingRatings !== null}
              onClick={() => void handleRefreshRatings(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {refreshingRatings === 'missing' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Star className="h-3.5 w-3.5" />
              )}
              <span>Refresh Missing</span>
            </button>
            <button
              type="button"
              disabled={refreshingRatings !== null}
              onClick={() => void handleRefreshRatings(false)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-700 bg-stone-900 px-3 py-1.5 text-xs font-medium text-stone-200 transition hover:border-stone-600 hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {refreshingRatings === 'all' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Refresh All</span>
            </button>
          </div>
        </div>
      </SettingsPanel>

      <AutoMatchSettingsSection
        onOpenGoogleBooksSettings={() => {
          setOpenGoogleBooksCount((c) => c + 1);
          requestAnimationFrame(() => {
            document
              .getElementById('google-books-settings')
              ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          });
        }}
      />

      <GoogleBooksSettingsSection autoOpenKey={openGoogleBooksCount} />

      <AudioIdentifySettingsSection />
    </div>
  );
}
