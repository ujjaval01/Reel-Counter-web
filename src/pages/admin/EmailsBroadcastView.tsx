import { useState, useEffect, useMemo } from 'react';
import {
  Mail,
  Bell,
  Send,
  RefreshCw,
  Search,
  Copy,
  Check,
  CheckSquare,
  Square,
  AlertCircle,
  CheckCircle2,
  Sparkles,
} from 'lucide-react';
import { useAdminAuth } from './AdminAuthContext';
import { UserAvatar } from '../../components/UserAvatar';
import { TableSkeletonRows } from './AdminSkeleton';

const EMAIL_TEMPLATES = [
  {
    id: 'update',
    label: '+ App Update',
    badgeClass: 'bg-[#FFF1E7] hover:bg-[#FFE2D5] text-[#D9631E]',
    subject: 'New ReelCounter Update Available!',
    message:
      'Hey Scroller!\n\nA fresh ReelCounter update is live on Google Play with smoother tracking, new 3D avatars, and improved daily insights.\n\nUpdate now and keep your mindful streak going!',
  },
  {
    id: 'comeback',
    label: '+ Use App / Comeback',
    badgeClass: 'bg-[#FFE2D5] hover:bg-[#FFD2BE] text-[#FF5E42]',
    subject: 'We miss you on ReelCounter!',
    message:
      'Hey there!\n\nIt looks like you haven’t checked your ReelCounter stats lately. Open the app today to track your Instagram Reels, YouTube Shorts, and Facebook Reels effortlessly and see where you rank on the live leaderboard!',
  },
  {
    id: 'issue',
    label: '+ Facing Any Issue?',
    badgeClass: 'bg-rose-50 hover:bg-rose-100 text-rose-700',
    subject: 'Quick Check-in: Is ReelCounter working smoothly for you?',
    message:
      'Hey!\n\nWe noticed your account has been quiet recently and wanted to check if you are facing any issue with counting, Accessibility permission, or app performance.\n\nJust reply to this email (sainiujvl@gmail.com) with your device model and issue — we will fix it right away!',
  },
  {
    id: 'reminder',
    label: '+ Mindful Check-in',
    badgeClass: 'bg-[#E4F5EE] hover:bg-[#D1EFE2] text-[#2D8A78]',
    subject: 'Mindful Scroll Check-In',
    message:
      'Hey there!\n\nJust a quick reminder to check your daily reel limit in ReelCounter today. Stay in control of your screen time and protect your focus!',
  },
  {
    id: 'challenge',
    label: '+ Battle Challenge',
    badgeClass: 'bg-slate-100 hover:bg-slate-200 text-[#25334A]',
    subject: 'Weekend Battle Challenge!',
    message:
      'Ready to test your focus?\n\nChallenge a friend in ReelCounter Battle Mode this weekend and climb the Weekly Leaderboard!',
  },
  {
    id: 'feedback',
    label: '+ Rate & Feedback',
    badgeClass: 'bg-amber-50 hover:bg-amber-100 text-amber-800',
    subject: 'How is your experience with ReelCounter?',
    message:
      'Hey Scroller!\n\nThank you for being part of ReelCounter! If you are enjoying tracking your screen time, please take 10 seconds to leave a 5-star review on Google Play — it helps us grow and add more features.\n\nHave a feature idea? Reply to this email anytime!',
  },
  {
    id: 'avatars',
    label: '+ New 3D Avatars',
    badgeClass: 'bg-purple-50 hover:bg-purple-100 text-purple-700',
    subject: '24 New 3D Character Avatars Unlocked!',
    message:
      'Hey!\n\nWe just added 24 awesome 3D character avatars to ReelCounter. Open the app → Profile → Pick your favorite 3D character and show it off on the global leaderboard!',
  },
  {
    id: 'bubble',
    label: '+ Floating Bubble Tip',
    badgeClass: 'bg-sky-50 hover:bg-sky-100 text-sky-700',
    subject: 'Pro Tip: Enable Floating Counter & Widgets',
    message:
      'Hey!\n\nDid you know you can see your live reel count while scrolling Instagram or YouTube without opening ReelCounter? Enable the Floating Bubble or add the Android Home Screen Widget in Settings for instant awareness!',
  },
  {
    id: 'streak',
    label: '+ Streak Saver',
    badgeClass: 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700',
    subject: 'Keep Your Mindful Streak Alive Today!',
    message:
      'Hey!\n\nDon’t let today slip by — stay under your daily reel goal in ReelCounter and keep your mindful streak going strong!',
  },
  {
    id: 'maintenance',
    label: '+ Bug Fix / Notice',
    badgeClass: 'bg-zinc-100 hover:bg-zinc-200 text-zinc-700',
    subject: 'Important ReelCounter Service Update',
    message:
      'Hey everyone,\n\nWe just rolled out a stability and leaderboard sync improvement on our servers. Please reopen ReelCounter once to sync your latest stats cleanly.\n\nThanks for your support!',
  },
];

interface EmailsBroadcastViewProps {
  cache: any;
  setCache: (data: any) => void;
}

export default function EmailsBroadcastView({ cache, setCache }: EmailsBroadcastViewProps) {
  const { fetchAdminApi } = useAdminAuth();
  const [contacts, setContacts] = useState<any[]>(cache?.contacts || []);
  const [loading, setLoading] = useState<boolean>(!cache);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'active_today' | 'google' | 'inactive_week' | 'inactive_all'>('all');
  const [selectedUids, setSelectedUids] = useState<Set<string>>(new Set());
  const [copiedAll, setCopiedAll] = useState(false);

  // Composer state
  const [deliveryMode, setDeliveryMode] = useState<'both' | 'email' | 'notification'>('both');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<any | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  const fetchContacts = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminApi('/api/admin/emails');
      if (res?.success) {
        setContacts(res.contacts || []);
        setCache({ contacts: res.contacts || [], cachedAt: Date.now() });
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load user emails.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!cache) {
      fetchContacts();
    }
  }, []);

  const filteredContacts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const nowMs = Date.now();

    return contacts.filter((c) => {
      if (filterMode === 'active_today' && (c.todayReels || 0) <= 0) return false;
      if (filterMode === 'google' && c.isAnonymous) return false;
      if (filterMode === 'inactive_week') {
        const lastMs = c.updatedAt ? Date.parse(c.updatedAt) : 0;
        if (lastMs && !isNaN(lastMs) && nowMs - lastMs < sevenDaysMs) return false;
      }
      if (filterMode === 'inactive_all' && (c.totalReels || 0) > 0) return false;

      if (!q) return true;
      return (
        String(c.displayName || '').toLowerCase().includes(q) ||
        String(c.username || '').toLowerCase().includes(q) ||
        String(c.email || '').toLowerCase().includes(q)
      );
    });
  }, [contacts, search, filterMode]);

  const toggleSelect = (uid: string) => {
    setSelectedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedUids(new Set(filteredContacts.map((c) => c.uid)));
  };

  const clearSelection = () => {
    setSelectedUids(new Set());
  };

  const copyAllEmails = () => {
    const targetList =
      selectedUids.size > 0
        ? filteredContacts.filter((c) => selectedUids.has(c.uid))
        : filteredContacts;
    const text = targetList.map((c) => c.email).join(', ');
    if (text && navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2000);
    }
  };

  const applyTemplate = (tpl: (typeof EMAIL_TEMPLATES)[number]) => {
    setSubject(tpl.subject);
    setMessage(tpl.message);
  };

  const handleSendBroadcast = async (sendToAll = false) => {
    setSendError(null);
    setSendResult(null);

    if (!subject.trim() || !message.trim()) {
      setSendError('Please enter both a subject/title and a message.');
      return;
    }

    const targets = sendToAll
      ? filteredContacts
      : filteredContacts.filter((c) => selectedUids.has(c.uid));

    if (targets.length === 0) {
      setSendError('Please select at least one user, or click "Send to All Filtered".');
      return;
    }

    setSending(true);
    try {
      const res = await fetchAdminApi('/api/admin/broadcast', {
        method: 'POST',
        body: JSON.stringify({
          mode: deliveryMode,
          subject: subject.trim(),
          message: message.trim(),
          recipients: targets.map((t) => ({
            uid: t.uid,
            email: t.email,
            displayName: t.displayName,
          })),
        }),
      });
      if (res?.success) {
        setSendResult(res);
      } else {
        setSendError(res?.error || 'Broadcast failed.');
      }
    } catch (err: any) {
      setSendError(err?.message || 'Failed to send broadcast.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-heading font-extrabold text-[#25334A] flex items-center gap-2">
            <Mail className="w-5 h-5 text-[#FF765E]" />
            User Emails &amp; 1-Click Broadcast
          </h3>
          <p className="text-xs text-[#687386] font-medium">
            View all registered user emails and send instant emails or in-app notifications
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={copyAllEmails}
            disabled={filteredContacts.length === 0}
            className="flex items-center gap-1.5 px-4 py-2 rounded-2xl bg-white hover:bg-[#FFFDF9] border border-[#F0E5DA] text-xs font-heading font-bold text-[#25334A] shadow-sm transition-all disabled:opacity-50"
          >
            {copiedAll ? <Check className="w-3.5 h-3.5 text-[#2D8A78]" /> : <Copy className="w-3.5 h-3.5 text-[#FF765E]" />}
            <span>{copiedAll ? 'Copied!' : selectedUids.size > 0 ? `Copy Selected (${selectedUids.size})` : `Copy All (${filteredContacts.length})`}</span>
          </button>

          <button
            onClick={fetchContacts}
            disabled={loading}
            className="p-2.5 rounded-2xl bg-white border border-[#F0E5DA] text-[#25334A] hover:bg-[#FFFDF9] shadow-sm transition-colors"
            title="Refresh Emails"
          >
            <RefreshCw className={`w-4 h-4 text-[#FF765E] ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-3xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Main 2-column layout: Composer + User Emails Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Composer Card */}
        <div className="xl:col-span-5 bg-white border border-[#F0E5DA] rounded-3xl p-6 shadow-[0_10px_25px_-4px_rgba(37,51,74,0.05)] space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-heading font-extrabold text-[#25334A] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#FF765E]" />
              Compose Broadcast
            </h4>
            <span className="text-[11px] font-mono font-bold text-[#2D8A78] bg-[#E4F5EE] px-2.5 py-0.5 rounded-full">
              {selectedUids.size > 0 ? `${selectedUids.size} selected` : `${filteredContacts.length} visible`}
            </span>
          </div>

          {/* Delivery Mode */}
          <div className="grid grid-cols-3 gap-2 p-1 rounded-2xl bg-[#FFF8EF] border border-[#F0E5DA]">
            {[
              { id: 'both', label: 'Both', icon: Sparkles },
              { id: 'email', label: 'Email', icon: Mail },
              { id: 'notification', label: 'Notify', icon: Bell },
            ].map((m) => {
              const Icon = m.icon;
              const active = deliveryMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setDeliveryMode(m.id as any)}
                  className={`py-2 px-2 rounded-xl text-xs font-heading font-bold flex items-center justify-center gap-1.5 transition-all ${
                    active
                      ? 'bg-[#FF765E] text-white shadow-sm'
                      : 'text-[#687386] hover:text-[#25334A]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          {/* Quick Templates */}
          <div className="space-y-1.5">
            <span className="text-[10px] font-heading font-extrabold uppercase tracking-wider text-[#687386]">
              Quick Auto-Fill Shortcuts ({EMAIL_TEMPLATES.length})
            </span>
            <div className="flex flex-wrap gap-1.5">
              {EMAIL_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => applyTemplate(tpl)}
                  className={`px-2.5 py-1 rounded-xl text-[11px] font-heading font-bold transition-colors ${tpl.badgeClass}`}
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                Subject / Notification Title
              </label>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. New ReelCounter Update is Live!"
                className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs text-[#25334A] focus:outline-none focus:ring-2 focus:ring-[#FF765E]/20 focus:border-[#FF765E]"
              />
            </div>

            <div>
              <label className="block text-xs font-heading font-bold text-[#25334A] mb-1">
                Message Body
              </label>
              <textarea
                rows={5}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Write your announcement, update notes, or reminder..."
                className="w-full px-3.5 py-2.5 rounded-2xl bg-[#FFFDF9] border border-[#F0E5DA] text-xs text-[#25334A] focus:outline-none focus:ring-2 focus:ring-[#FF765E]/20 focus:border-[#FF765E] resize-y"
              />
            </div>
          </div>

          {sendError && (
            <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{sendError}</span>
            </div>
          )}

          {sendResult && (
            <div className="p-3.5 rounded-2xl bg-[#E4F5EE] border border-[#45BFA8]/40 text-[#25334A] text-xs space-y-1">
              <div className="font-heading font-extrabold text-[#2D8A78] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>Broadcast Processed!</span>
              </div>
              <p className="text-[11px] text-[#4A5568]">
                Emails Sent: <strong>{sendResult.emailsSent}</strong> &bull; Failed:{' '}
                <strong>{sendResult.emailsFailed}</strong> &bull; In-App Notifications Saved:{' '}
                <strong>{sendResult.notificationSaved}</strong>
              </p>
              {Array.isArray(sendResult.emailErrors) && sendResult.emailErrors.length > 0 && (
                <p className="text-[11px] text-rose-700 font-mono pt-1">
                  {sendResult.emailErrors[0]}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => handleSendBroadcast(false)}
              disabled={sending || selectedUids.size === 0}
              className="flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-2xl bg-gradient-to-r from-[#FF7E67] to-[#FF6F56] text-white text-xs font-heading font-bold shadow-md hover:-translate-y-0.5 transition-all disabled:opacity-45 disabled:hover:translate-y-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sending ? 'Sending...' : `Send to Selected (${selectedUids.size})`}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSendBroadcast(true)}
              disabled={sending || filteredContacts.length === 0}
              className="py-3 px-4 rounded-2xl bg-[#25334A] hover:bg-[#1B2638] text-white text-xs font-heading font-bold shadow-sm transition-all disabled:opacity-45"
            >
              1-Click Send All ({filteredContacts.length})
            </button>
          </div>
        </div>

        {/* User Emails Roster */}
        <div className="xl:col-span-7 bg-white border border-[#F0E5DA] rounded-3xl overflow-hidden shadow-[0_10px_25px_-4px_rgba(37,51,74,0.05)]">
          <div className="p-4 border-b border-[#F0E5DA] bg-[#FFFDF9] flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#687386]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, @username, or email..."
                className="w-full pl-10 pr-3 py-2 rounded-2xl bg-white border border-[#F0E5DA] text-xs text-[#25334A] focus:outline-none focus:ring-2 focus:ring-[#FF765E]/20"
              />
            </div>

            <div className="flex items-center gap-2">
              <select
                value={filterMode}
                onChange={(e) => {
                  setFilterMode(e.target.value as any);
                  setSelectedUids(new Set());
                }}
                className="px-3 py-2 rounded-2xl bg-white border border-[#F0E5DA] text-xs font-heading font-bold text-[#25334A]"
              >
                <option value="all">All Emails ({contacts.length})</option>
                <option value="active_today">Active Today</option>
                <option value="inactive_week">Inactive Last Week (7+ Days)</option>
                <option value="inactive_all">All-Time Inactive (0 Reels)</option>
                <option value="google">Google Verified</option>
              </select>

              <button
                type="button"
                onClick={selectedUids.size === filteredContacts.length && filteredContacts.length > 0 ? clearSelection : selectAllVisible}
                className="px-3 py-2 rounded-2xl bg-[#FFF1E7] hover:bg-[#FFE2D5] text-[#FF765E] text-xs font-heading font-bold whitespace-nowrap"
              >
                {selectedUids.size === filteredContacts.length && filteredContacts.length > 0 ? 'Clear' : 'Select All'}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FFF8EF] text-[#687386] font-heading font-extrabold uppercase tracking-wider text-[11px] border-b border-[#F0E5DA] sticky top-0 z-10">
                <tr>
                  <th className="p-3.5 w-10 text-center">Pick</th>
                  <th className="p-3.5">User</th>
                  <th className="p-3.5">Email Address</th>
                  <th className="p-3.5 text-right">Reels</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0E5DA]/60 text-[#25334A]">
                {loading && contacts.length === 0 ? (
                  <TableSkeletonRows rows={6} cols={4} />
                ) : filteredContacts.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="p-10 text-center text-[#687386] font-medium">
                      No users with email addresses found.
                    </td>
                  </tr>
                ) : (
                  filteredContacts.map((c) => {
                    const checked = selectedUids.has(c.uid);
                    return (
                      <tr
                        key={c.uid}
                        onClick={() => toggleSelect(c.uid)}
                        className={`cursor-pointer transition-colors ${
                          checked ? 'bg-[#FFF1E7]/60' : 'hover:bg-[#FFFDF9]'
                        }`}
                      >
                        <td className="p-3.5 text-center">
                          {checked ? (
                            <CheckSquare className="w-4 h-4 text-[#FF765E] mx-auto" />
                          ) : (
                            <Square className="w-4 h-4 text-[#94A3B8] mx-auto" />
                          )}
                        </td>
                        <td className="p-3.5">
                          <div className="flex items-center gap-2.5">
                            <UserAvatar
                              user={c}
                              className="w-8 h-8 rounded-xl bg-[#FFF8EF] border border-[#F0E5DA]"
                              textClassName="text-xs font-bold text-[#687386]"
                            />
                            <div className="min-w-0">
                              <p className="font-heading font-bold text-xs text-[#25334A] truncate max-w-[130px]">
                                {c.displayName}
                              </p>
                              <p className="text-[10px] text-[#687386] font-mono truncate">@{c.username}</p>
                            </div>
                          </div>
                        </td>
                        <td className="p-3.5 font-mono text-[11px] text-[#25334A] break-all">
                          {c.email}
                        </td>
                        <td className="p-3.5 text-right font-heading font-bold text-xs text-[#FF765E] whitespace-nowrap">
                          {(c.totalReels || 0).toLocaleString()}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
