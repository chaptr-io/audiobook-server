import { BookOpen, Loader2, Target, X } from 'lucide-react';
import { useState } from 'react';
import { Modal } from '../ui/Modal';

interface GoalsModalProps {
  dailyGoalMinutes: number;
  annualBooksGoal: number;
  onSave: (next: { dailyGoalMinutes: number; annualBooksGoal: number }) => Promise<void>;
  onClose: () => void;
}

const DAILY_PRESETS = [0, 15, 30, 45, 60, 90, 120] as const;
const ANNUAL_PRESETS = [0, 6, 12, 24, 36, 52] as const;

export function GoalsModal({
  dailyGoalMinutes,
  annualBooksGoal,
  onSave,
  onClose,
}: GoalsModalProps) {
  const [daily, setDaily] = useState(dailyGoalMinutes);
  const [annual, setAnnual] = useState(annualBooksGoal);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const normalizedDaily = Math.max(0, Math.min(600, Math.round(daily)));
  const normalizedAnnual = Math.max(0, Math.min(500, Math.round(annual)));
  const hasChanges = normalizedDaily !== dailyGoalMinutes || normalizedAnnual !== annualBooksGoal;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !hasChanges) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        dailyGoalMinutes: normalizedDaily,
        annualBooksGoal: normalizedAnnual,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save listening goals');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      disableClose={saving}
      ariaLabelledBy="stats-goals-modal-title"
      panelClassName="max-w-md rounded-2xl border border-stone-800 bg-stone-950 shadow-2xl"
    >
      <div className="overflow-y-auto p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Target className="h-5 w-5 theme-accent-2-text" />
            <h2 id="stats-goals-modal-title" className="text-base font-bold text-stone-100">
              Listening Goals
            </h2>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close listening goals modal"
            className="rounded-lg p-1.5 text-stone-400 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-1.5 text-xs text-stone-400">
          Synced to your account across desktop, mobile web, and Android.
        </p>

        {error && (
          <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-5">
          {/* Daily Listening Goal */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="stats-daily-goal-input"
                className="flex items-center gap-1.5 text-xs font-semibold text-stone-200"
              >
                <Target className="h-3.5 w-3.5 theme-accent-2-text" />
                <span>Daily Listening Goal (minutes)</span>
              </label>
              <span className="text-xs font-medium theme-accent-2-text">
                {daily > 0 ? `${daily} min/day` : 'Off'}
              </span>
            </div>

            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
              {DAILY_PRESETS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setDaily(mins)}
                  className={`rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                    daily === mins
                      ? 'bg-emerald-500 text-stone-950'
                      : 'border border-stone-800 bg-stone-900 text-stone-300 hover:bg-stone-800'
                  }`}
                >
                  {mins === 0 ? 'Off' : `${mins}m`}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                id="stats-daily-goal-input"
                name="dailyGoalMinutes"
                type="number"
                min={0}
                max={600}
                step={5}
                value={daily}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setDaily(Number.isFinite(v) ? Math.max(0, Math.min(600, v)) : 0);
                }}
                className="w-28 rounded-xl border border-stone-800 bg-stone-900 px-3 py-1.5 text-sm font-medium text-stone-100 focus:border-emerald-500 focus:outline-none"
              />
              <span className="text-xs text-stone-500">minutes per day (0 to disable)</span>
            </div>
          </div>

          {/* Annual Books Goal */}
          <div className="space-y-2.5 border-t border-stone-800/80 pt-4">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="stats-annual-goal-input"
                className="flex items-center gap-1.5 text-xs font-semibold text-stone-200"
              >
                <BookOpen className="h-3.5 w-3.5 text-amber-400" />
                <span>Annual Books Goal ({new Date().getFullYear()})</span>
              </label>
              <span className="text-xs font-medium text-amber-300">
                {annual > 0 ? `${annual} books/year` : 'Off'}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
              {ANNUAL_PRESETS.map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => setAnnual(count)}
                  className={`rounded-lg px-2 py-1.5 text-xs font-semibold transition ${
                    annual === count
                      ? 'bg-amber-500 text-stone-950'
                      : 'border border-stone-800 bg-stone-900 text-stone-300 hover:bg-stone-800'
                  }`}
                >
                  {count === 0 ? 'Off' : count}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <input
                id="stats-annual-goal-input"
                name="annualBooksGoal"
                type="number"
                min={0}
                max={500}
                step={1}
                value={annual}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setAnnual(Number.isFinite(v) ? Math.max(0, Math.min(500, v)) : 0);
                }}
                className="w-28 rounded-xl border border-stone-800 bg-stone-900 px-3 py-1.5 text-sm font-medium text-stone-100 focus:border-amber-500 focus:outline-none"
              />
              <span className="text-xs text-stone-500">books per year (0 to disable)</span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-xl border border-stone-800 bg-stone-900 px-4 py-2 text-xs font-semibold text-stone-300 transition hover:bg-stone-800 hover:text-stone-100 disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !hasChanges}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Goals</span>
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}
