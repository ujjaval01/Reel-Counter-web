import { useState, useEffect } from 'react';
import {
  Gift,
  Sparkles,
  Power,
  AlertOctagon,
  Calendar,
  Users,
  Sliders,
  Save,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  X,
  Music,
  Eye,
} from 'lucide-react';
import { useAdminAuth } from './AdminAuthContext';
import { Skeleton } from './AdminSkeleton';

const ALL_SLIDES = [
  { key: 'intro', label: '1. Intro Slide', desc: 'Opening welcome & title' },
  { key: 'total_reels', label: '2. Total Reels', desc: 'Total annual reels scrolled' },
  { key: 'platform_breakdown', label: '3. Platform Breakdown', desc: 'IG, YouTube, FB, Snapchat split' },
  { key: 'time_spent', label: '4. Time Spent', desc: 'Estimated hours & days watched' },
  { key: 'activity_highlights', label: '5. Activity Highlights', desc: 'Peak day, streak & active days' },
  { key: 'personality', label: '6. Scroll Personality', desc: 'Dynamic scroller archetype badge' },
  { key: 'achievements', label: '7. Achievements', desc: 'Milestones & badges unlocked' },
  { key: 'battle_journey', label: '8. Battle Journey', desc: '1v1 friend battle win/loss stats' },
  { key: 'community_ranking', label: '9. Community Ranking', desc: 'Global percentile & top rank' },
  { key: 'summary', label: '10. Final Summary', desc: 'Shareable recap card & outro' },
];

// Convert epoch ms to "YYYY-MM-DDTHH:mm" in Asia/Kolkata (+05:30) for <input type="datetime-local">
function msToIstInput(ms: number): string {
  const istDate = new Date(ms + 330 * 60 * 1000);
  return istDate.toISOString().slice(0, 16);
}

// Convert "YYYY-MM-DDTHH:mm" (interpreted as Asia/Kolkata +05:30) to epoch ms
function istInputToMs(val: string): number {
  if (!val) return NaN;
  return Date.parse(`${val}:00+05:30`);
}

function formatIstDisplay(isoOrMs: string | number | null | undefined): string {
  if (!isoOrMs) return 'Never';
  const d = new Date(isoOrMs);
  if (isNaN(d.getTime())) return 'N/A';
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }) + ' IST';
}

function parseUidList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

interface YearlyRecapViewProps {
  cache: any;
  setCache: (data: any) => void;
}

export default function YearlyRecapView({ cache, setCache }: YearlyRecapViewProps) {
  const { fetchAdminApi } = useAdminAuth();
  const [loading, setLoading] = useState<boolean>(!cache);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showEmergencyConfirm, setShowEmergencyConfirm] = useState<boolean>(false);

  const [liveStatus, setLiveStatus] = useState<string>(cache?.liveStatus || 'DISABLED');
  const [adminUid, setAdminUid] = useState<string>(cache?.adminUid || '');
  const [updatedAt, setUpdatedAt] = useState<string | null>(cache?.config?.updatedAt || null);
  const [updatedBy, setUpdatedBy] = useState<string | null>(cache?.config?.updatedBy || null);

  // Form state matching appConfig/yearlyRecap 1:1
  const [enabled, setEnabled] = useState<boolean>(cache?.config?.enabled ?? false);
  const [emergencyOff, setEmergencyOff] = useState<boolean>(cache?.config?.emergencyOff ?? false);
  const [campaignId, setCampaignId] = useState<string>(cache?.config?.campaignId || 'wrapped_2026');
  const [year, setYear] = useState<number>(cache?.config?.year || 2026);
  const [title, setTitle] = useState<string>(cache?.config?.title || 'Your 2026 Wrapped');
  const [description, setDescription] = useState<string>(cache?.config?.description || '');
  const [introText, setIntroText] = useState<string>(cache?.config?.introText || '');
  const [finalMessage, setFinalMessage] = useState<string>(cache?.config?.finalMessage || '');
  const [outroMessage, setOutroMessage] = useState<string>(cache?.config?.outroMessage || '');
  const [musicAssetName, setMusicAssetName] = useState<string>(cache?.config?.musicAssetName || 'original_ambient_2026');

  const [startAtInput, setStartAtInput] = useState<string>(() =>
    msToIstInput(cache?.config?.startAtMs || Date.parse('2026-12-31T00:00:00+05:30'))
  );
  const [endAtInput, setEndAtInput] = useState<string>(() =>
    msToIstInput(cache?.config?.endAtMs || Date.parse('2027-01-06T00:00:00+05:30'))
  );

  const [bannerEnabled, setBannerEnabled] = useState<boolean>(cache?.config?.bannerEnabled ?? false);
  const [bannerTitle, setBannerTitle] = useState<string>(cache?.config?.bannerTitle || 'Your 2026 Recap is Ready! 🎉');
  const [bannerDescription, setBannerDescription] = useState<string>(
    cache?.config?.bannerDescription || 'See your year of scrolling, insights and achievements.'
  );
  const [bannerImageUrl, setBannerImageUrl] = useState<string>(cache?.config?.bannerImageUrl || '');

  const [targetingMode, setTargetingMode] = useState<'ALL_ELIGIBLE' | 'SELECTED_ONLY'>(
    cache?.config?.targetingMode === 'SELECTED_ONLY' ? 'SELECTED_ONLY' : 'ALL_ELIGIBLE'
  );
  const [allowedUsersText, setAllowedUsersText] = useState<string>(
    (cache?.config?.allowedUsers || []).join('\n')
  );
  const [excludedUsersText, setExcludedUsersText] = useState<string>(
    (cache?.config?.excludedUsers || []).join('\n')
  );
  const [disabledSlides, setDisabledSlides] = useState<string[]>(cache?.config?.disabledSlides || []);

  const hydrateFromResponse = (res: any) => {
    const c = res?.config;
    if (!c) return;
    setLiveStatus(res.liveStatus || 'DISABLED');
    setAdminUid(res.adminUid || '');
    setUpdatedAt(c.updatedAt || null);
    setUpdatedBy(c.updatedBy || null);

    setEnabled(Boolean(c.enabled));
    setEmergencyOff(Boolean(c.emergencyOff));
    setCampaignId(c.campaignId || 'wrapped_2026');
    setYear(Number(c.year) || 2026);
    setTitle(c.title || 'Your 2026 Wrapped');
    setDescription(c.description || '');
    setIntroText(c.introText || '');
    setFinalMessage(c.finalMessage || '');
    setOutroMessage(c.outroMessage || '');
    setMusicAssetName(c.musicAssetName || 'original_ambient_2026');

    if (c.startAtMs) setStartAtInput(msToIstInput(c.startAtMs));
    if (c.endAtMs) setEndAtInput(msToIstInput(c.endAtMs));

    setBannerEnabled(Boolean(c.bannerEnabled));
    setBannerTitle(c.bannerTitle || 'Your 2026 Recap is Ready! 🎉');
    setBannerDescription(c.bannerDescription || 'See your year of scrolling, insights and achievements.');
    setBannerImageUrl(c.bannerImageUrl || '');

    setTargetingMode(c.targetingMode === 'SELECTED_ONLY' ? 'SELECTED_ONLY' : 'ALL_ELIGIBLE');
    setAllowedUsersText(Array.isArray(c.allowedUsers) ? c.allowedUsers.join('\n') : '');
    setExcludedUsersText(Array.isArray(c.excludedUsers) ? c.excludedUsers.join('\n') : '');
    setDisabledSlides(Array.isArray(c.disabledSlides) ? c.disabledSlides : []);
  };

  const fetchConfig = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminApi('/api/admin/yearly-recap');
      if (res?.success) {
        hydrateFromResponse(res);
        setCache({ ...res, cachedAt: Date.now() });
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load Yearly Recap config.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!cache) {
      fetchConfig();
    }
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const handleSave = async (overridePayload?: Record<string, any>) => {
    setError(null);
    const trimmedCampaignId = (overridePayload?.campaignId ?? campaignId).trim();
    if (!trimmedCampaignId) {
      setError('Campaign ID cannot be empty.');
      return;
    }

    const startAtMs = overridePayload?.startAtMs ?? istInputToMs(startAtInput);
    const endAtMs = overridePayload?.endAtMs ?? istInputToMs(endAtInput);
    if (isNaN(startAtMs) || isNaN(endAtMs)) {
      setError('Please provide valid Start and End dates in IST.');
      return;
    }
    if (endAtMs <= startAtMs) {
      setError('End Date & Time must be after Start Date & Time.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        enabled,
        emergencyOff,
        campaignId: trimmedCampaignId,
        year: Number(year) || 2026,
        title,
        description,
        introText,
        finalMessage,
        outroMessage,
        musicAssetName,
        startAtMs,
        endAtMs,
        bannerEnabled,
        bannerTitle,
        bannerDescription,
        bannerImageUrl: bannerImageUrl.trim(),
        targetingMode,
        allowedUsers: parseUidList(allowedUsersText),
        excludedUsers: parseUidList(excludedUsersText),
        disabledSlides,
        ...overridePayload,
      };

      const res = await fetchAdminApi('/api/admin/yearly-recap', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (res?.success) {
        hydrateFromResponse(res);
        setCache({ ...res, cachedAt: Date.now() });
        showToast(
          overridePayload?.emergencyOff
            ? 'Emergency OFF activated! Recap hidden across all devices.'
            : 'Yearly Recap configuration saved to Firestore!'
        );
      } else {
        setError(res?.error || 'Failed to save configuration.');
      }
    } catch (err: any) {
      setError(err?.message || 'Permission denied or server error while saving.');
    } finally {
      setSaving(false);
    }
  };

  const toggleSlide = (key: string) => {
    setDisabledSlides((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const applyTestPreset = () => {
    const now = Date.now();
    setEnabled(true);
    setBannerEnabled(true);
    setEmergencyOff(false);
    setTargetingMode('SELECTED_ONLY');
    if (adminUid) {
      const existing = parseUidList(allowedUsersText);
      if (!existing.includes(adminUid)) {
        setAllowedUsersText([adminUid, ...existing].join('\n'));
      }
    }
    setStartAtInput(msToIstInput(now - 60 * 60 * 1000));
    setEndAtInput(msToIstInput(now + 7 * 24 * 60 * 60 * 1000));
    showToast('Test preset applied to form. Click "Save Configuration" to publish.');
  };

  const applyPublicLaunchPreset = () => {
    setEnabled(true);
    setBannerEnabled(true);
    setEmergencyOff(false);
    setTargetingMode('ALL_ELIGIBLE');
    setStartAtInput('2026-12-31T00:00');
    setEndAtInput('2027-01-06T00:00');
    showToast('Public launch schedule (31 Dec – 5 Jan IST) applied. Click "Save Configuration" to publish.');
  };

  const statusBadgeMap: Record<string, string> = {
    LIVE: 'bg-[#E4F5EE] text-[#2D8A78] border-[#45BFA8]/40',
    SCHEDULED: 'bg-sky-50 text-sky-700 border-sky-200',
    EXPIRED: 'bg-amber-50 text-amber-700 border-amber-200',
    DISABLED: 'bg-slate-100 text-[#687386] border-[#F0E5DA]',
    'EMERGENCY OFF': 'bg-rose-100 text-rose-700 border-rose-300',
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-24 w-full rounded-3xl" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Skeleton className="h-72 w-full rounded-3xl" />
          <Skeleton className="h-72 w-full rounded-3xl" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 px-5 py-3.5 rounded-2xl bg-[#25334A] text-white text-xs font-heading font-bold shadow-xl flex items-center gap-2.5 animate-in fade-in slide-in-from-bottom-4">
          <CheckCircle2 className="w-4 h-4 text-[#45BFA8]" />
          <span>{toast}</span>
        </div>
      )}

      {/* 1. Live Status Bar */}
      <div className="p-5 rounded-3xl bg-white border border-[#F0E5DA] shadow-[0_10px_25px_-4px_rgba(37,51,74,0.05)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#FF7E67] to-[#FFB36B] flex items-center justify-center text-white shadow-md shrink-0">
            <Gift className="w-6 h-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-base font-heading font-extrabold text-[#25334A]">
                Yearly Recap (Wrapped) Control
              </h3>
              <span
                className={`px-3 py-0.5 rounded-full text-[11px] font-heading font-extrabold border ${
                  statusBadgeMap[liveStatus] || statusBadgeMap.DISABLED
                }`}
              >
                {liveStatus}
              </span>
            </div>
            <p className="text-[11px] text-[#687386] mt-1 font-medium">
              Firestore: <code className="font-mono text-[#FF765E]">appConfig/yearlyRecap</code> &bull; Last Updated:{' '}
              <span className="font-semibold text-[#25334A]">{formatIstDisplay(updatedAt)}</span>
              {updatedBy && (
                <>
                  {' '}
                  &bull; By: <code className="font-mono text-[#25334A]">{updatedBy.slice(0, 10)}...</code>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={fetchConfig}
            disabled={loading || saving}
            className="px-3.5 py-2 rounded-2xl bg-[#FFFDF9] hover:bg-[#FFF1E7] border border-[#F0E5DA] text-xs font-heading font-bold text-[#25334A] flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#FF765E]" />
            <span>Reload</span>
          </button>

          <button
            type="button"
            onClick={() => handleSave()}
            disabled={saving}
            className="px-5 py-2.5 rounded-2xl bg-gradient-to-r from-[#FF7E67] to-[#FF6F56] text-white text-xs font-heading font-bold shadow-[0_6px_16px_rgba(255,118,94,0.35)] hover:-translate-y-0.5 transition-all flex items-center gap-2 disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save Configuration'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-3xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* 2. Quick Master Toggles & Presets */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Master Enable */}
        <div className="p-5 rounded-3xl bg-white border border-[#F0E5DA] shadow-sm flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-heading font-extrabold text-[#25334A] flex items-center gap-1.5">
              <Power className="w-4 h-4 text-[#2D8A78]" />
              Enable Recap Campaign
            </p>
            <p className="text-[11px] text-[#687386] mt-0.5">Master ON/OFF switch</p>
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !enabled;
              setEnabled(next);
              if (next) setEmergencyOff(false);
            }}
            className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center ${
              enabled && !emergencyOff ? 'bg-[#2D8A78] justify-end' : 'bg-slate-200 justify-start'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-white shadow-sm" />
          </button>
        </div>

        {/* Home Screen Card */}
        <div className="p-5 rounded-3xl bg-white border border-[#F0E5DA] shadow-sm flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-heading font-extrabold text-[#25334A] flex items-center gap-1.5">
              <Eye className="w-4 h-4 text-[#FF765E]" />
              Show Home Screen Card
            </p>
            <p className="text-[11px] text-[#687386] mt-0.5">Compact banner on Home tab</p>
          </div>
          <button
            type="button"
            onClick={() => setBannerEnabled(!bannerEnabled)}
            className={`w-12 h-7 rounded-full transition-colors p-1 flex items-center ${
              bannerEnabled && !emergencyOff ? 'bg-[#FF765E] justify-end' : 'bg-slate-200 justify-start'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-white shadow-sm" />
          </button>
        </div>

        {/* Emergency Kill Switch */}
        <div className="p-5 rounded-3xl bg-rose-50/70 border border-rose-200 shadow-sm flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-heading font-extrabold text-rose-800 flex items-center gap-1.5">
              <AlertOctagon className="w-4 h-4 text-rose-600" />
              Emergency Kill Switch
            </p>
            <p className="text-[11px] text-rose-600 mt-0.5">
              {emergencyOff ? 'ACTIVE — All recaps killed' : 'Instant shutdown'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowEmergencyConfirm(true)}
            className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-heading font-bold shadow-sm transition-colors"
          >
            {emergencyOff ? 'Kill Active' : 'Emergency OFF'}
          </button>
        </div>
      </div>

      {/* Quick Presets */}
      <div className="flex flex-wrap items-center gap-2.5">
        <span className="text-[11px] font-heading font-extrabold uppercase tracking-wider text-[#687386]">
          Safe Launch Presets:
        </span>
        <button
          type="button"
          onClick={applyTestPreset}
          className="px-3.5 py-1.5 rounded-xl bg-[#E4F5EE] hover:bg-[#D1EFE2] text-[#2D8A78] text-xs font-heading font-bold transition-colors"
        >
          1. Test on My Account Only
        </button>
        <button
          type="button"
          onClick={applyPublicLaunchPreset}
          className="px-3.5 py-1.5 rounded-xl bg-[#FFF1E7] hover:bg-[#FFE2D5] text-[#D9631E] text-xs font-heading font-bold transition-colors"
        >
          2. Public Launch (31 Dec – 5 Jan IST)
        </button>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Campaign & Schedule + Targeting */}
        <div className="lg:col-span-6 space-y-6">
          {/* Campaign & Schedule */}
          <div className="p-6 rounded-3xl bg-white border border-[#F0E5DA] shadow-sm space-y-4">
            <h4 className="text-xs font-heading font-extrabold uppercase tracking-wider text-[#25334A] flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#FF765E]" />
              Campaign &amp; Schedule (IST)
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                  Campaign ID
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={campaignId}
                  onChange={(e) => setCampaignId(e.target.value)}
                  placeholder="wrapped_2026"
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs font-mono text-[#25334A]"
                />
                <p className="text-[10px] text-[#687386] mt-1">
                  Auto-opens <strong>once per campaignId</strong>. Change to <code>wrapped_2026_v2</code> to re-trigger.
                </p>
              </div>
              <div>
                <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                  Target Year
                </label>
                <input
                  type="number"
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs font-mono text-[#25334A]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                  Start Date &amp; Time (IST)
                </label>
                <input
                  type="datetime-local"
                  value={startAtInput}
                  onChange={(e) => setStartAtInput(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs font-mono text-[#25334A]"
                />
              </div>
              <div>
                <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                  End Date &amp; Time (Exclusive IST)
                </label>
                <input
                  type="datetime-local"
                  value={endAtInput}
                  onChange={(e) => setEndAtInput(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs font-mono text-[#25334A]"
                />
              </div>
            </div>
          </div>

          {/* Targeting Controls */}
          <div className="p-6 rounded-3xl bg-white border border-[#F0E5DA] shadow-sm space-y-4">
            <h4 className="text-xs font-heading font-extrabold uppercase tracking-wider text-[#25334A] flex items-center gap-2">
              <Users className="w-4 h-4 text-[#2D8A78]" />
              Audience Targeting
            </h4>

            <div className="grid grid-cols-2 gap-2.5">
              {(['ALL_ELIGIBLE', 'SELECTED_ONLY'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setTargetingMode(mode)}
                  className={`py-2.5 px-3 rounded-2xl text-xs font-heading font-bold border transition-all ${
                    targetingMode === mode
                      ? 'bg-[#25334A] text-white border-[#25334A] shadow-sm'
                      : 'bg-[#FFFDF9] text-[#687386] border-[#F0E5DA] hover:text-[#25334A]'
                  }`}
                >
                  {mode === 'ALL_ELIGIBLE' ? 'All Eligible Users' : 'Selected UIDs Only'}
                </button>
              ))}
            </div>

            {targetingMode === 'SELECTED_ONLY' && (
              <div>
                <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                  Allowed User UIDs (one per line or comma-separated)
                </label>
                <textarea
                  rows={3}
                  value={allowedUsersText}
                  onChange={(e) => setAllowedUsersText(e.target.value)}
                  placeholder="Paste Firebase UIDs..."
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs font-mono text-[#25334A]"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                Excluded User UIDs (blocked from seeing recap)
              </label>
              <textarea
                rows={2}
                value={excludedUsersText}
                onChange={(e) => setExcludedUsersText(e.target.value)}
                placeholder="Optional UIDs to exclude..."
                className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs font-mono text-[#25334A]"
              />
            </div>
          </div>
        </div>

        {/* Right: Home Screen Card Editor + Live Preview */}
        <div className="lg:col-span-6 space-y-6">
          <div className="p-6 rounded-3xl bg-white border border-[#F0E5DA] shadow-sm space-y-4">
            <h4 className="text-xs font-heading font-extrabold uppercase tracking-wider text-[#25334A] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#FF765E]" />
              Home Screen Card &amp; Live Mobile Preview
            </h4>

            {/* Live Mobile Card Preview */}
            <div className="p-4 rounded-2xl bg-gradient-to-r from-[#FFF1E7] via-[#FFE7D9] to-[#FFDCC8] border-2 border-[#FF765E]/50 shadow-sm flex items-center justify-between gap-3">
              <div className="space-y-1.5 min-w-0 flex-1">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FF765E] text-white text-[9px] font-heading font-extrabold uppercase tracking-wider">
                  NEW ✨
                </span>
                <p className="font-heading font-extrabold text-sm text-[#25334A] truncate">
                  {bannerTitle || 'Your 2026 Recap is Ready! 🎉'}
                </p>
                <p className="text-[11px] text-[#687386] line-clamp-2 leading-snug">
                  {bannerDescription || 'See your year of scrolling, insights and achievements.'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {bannerImageUrl.trim() ? (
                  <img
                    src={bannerImageUrl.trim()}
                    alt="Recap banner"
                    className="w-12 h-12 rounded-xl object-cover border border-white shadow-sm"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center text-white shadow-md">
                    <Gift className="w-6 h-6" />
                  </div>
                )}
                <div className="w-8 h-8 rounded-full bg-white text-[#FF765E] flex items-center justify-center shadow-sm">
                  <ArrowRight className="w-4 h-4" />
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                  Banner Title
                </label>
                <input
                  type="text"
                  value={bannerTitle}
                  onChange={(e) => setBannerTitle(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs text-[#25334A]"
                />
              </div>
              <div>
                <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                  Banner Description
                </label>
                <input
                  type="text"
                  value={bannerDescription}
                  onChange={(e) => setBannerDescription(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs text-[#25334A]"
                />
              </div>
              <div>
                <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                  Optional Banner Image URL (leave empty for built-in gift box)
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={bannerImageUrl}
                    onChange={(e) => setBannerImageUrl(e.target.value)}
                    placeholder="https://..."
                    className="flex-1 px-3.5 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs text-[#25334A]"
                  />
                  {bannerImageUrl && (
                    <button
                      type="button"
                      onClick={() => setBannerImageUrl('')}
                      className="px-3 rounded-2xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-[#25334A]"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Story Content */}
          <div className="p-6 rounded-3xl bg-white border border-[#F0E5DA] shadow-sm space-y-3">
            <h4 className="text-xs font-heading font-extrabold uppercase tracking-wider text-[#25334A] flex items-center gap-2">
              <Music className="w-4 h-4 text-[#FF765E]" />
              Story Copy &amp; Audio
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">Recap Title</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">Music Asset Name</label>
                <input
                  type="text"
                  value={musicAssetName}
                  onChange={(e) => setMusicAssetName(e.target.value)}
                  className="w-full px-3 py-2 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">Slide 1 Intro Text</label>
              <input
                type="text"
                value={introText}
                onChange={(e) => setIntroText(e.target.value)}
                className="w-full px-3 py-2 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">Slide 10 Final Summary Message</label>
              <input
                type="text"
                value={finalMessage}
                onChange={(e) => setFinalMessage(e.target.value)}
                className="w-full px-3 py-2 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">MP4 Export Outro Branding</label>
              <input
                type="text"
                value={outroMessage}
                onChange={(e) => setOutroMessage(e.target.value)}
                className="w-full px-3 py-2 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 6. Slide Toggles */}
      <div className="p-6 rounded-3xl bg-white border border-[#F0E5DA] shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-heading font-extrabold uppercase tracking-wider text-[#25334A] flex items-center gap-2">
            <Sliders className="w-4 h-4 text-[#2D8A78]" />
            Story Slides Visibility ({ALL_SLIDES.length - disabledSlides.length}/{ALL_SLIDES.length} Active)
          </h4>
          {disabledSlides.length > 0 && (
            <button
              type="button"
              onClick={() => setDisabledSlides([])}
              className="text-xs font-heading font-bold text-[#FF765E] hover:underline"
            >
              Enable All Slides
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {ALL_SLIDES.map((s) => {
            const isEnabled = !disabledSlides.includes(s.key);
            return (
              <label
                key={s.key}
                className={`p-3 rounded-2xl border cursor-pointer transition-all flex items-start gap-2.5 ${
                  isEnabled
                    ? 'bg-[#FFFDF9] border-[#F0E5DA] hover:border-[#FF765E]/50'
                    : 'bg-slate-50 border-slate-200 opacity-60'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isEnabled}
                  onChange={() => toggleSlide(s.key)}
                  className="mt-0.5 accent-[#FF765E]"
                />
                <div className="min-w-0">
                  <p className="text-xs font-heading font-bold text-[#25334A] truncate">{s.label}</p>
                  <p className="text-[10px] text-[#687386] leading-tight mt-0.5">{s.desc}</p>
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {/* Emergency OFF Confirmation Modal */}
      {showEmergencyConfirm && (
        <div className="fixed inset-0 z-50 bg-[#25334A]/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white border border-rose-200 rounded-3xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h4 className="text-base font-heading font-extrabold text-rose-700 flex items-center gap-2">
                <AlertOctagon className="w-5 h-5" />
                Confirm Emergency Kill Switch
              </h4>
              <button
                type="button"
                onClick={() => setShowEmergencyConfirm(false)}
                className="p-1 rounded-full hover:bg-slate-100"
              >
                <X className="w-4 h-4 text-[#687386]" />
              </button>
            </div>
            <p className="text-xs text-[#687386] leading-relaxed">
              This will immediately set <code>emergencyOff: true</code>, <code>enabled: false</code>, and{' '}
              <code>bannerEnabled: false</code> in Firestore, hiding the Yearly Recap card and cancelling active recap rendering across all devices.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowEmergencyConfirm(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-heading font-bold text-[#25334A]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowEmergencyConfirm(false);
                  handleSave({ emergencyOff: true, enabled: false, bannerEnabled: false });
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-heading font-bold shadow-sm"
              >
                Activate Emergency OFF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
