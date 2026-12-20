'use client';

/**
 * Admin-Provisioned Doctor Sign-In Page.
 * Self-signup, password changes/resets, and passwordless Quick Access are intentionally disabled;
 * accounts and passwords are issued exclusively by the clinic administrator.
 */
import { Suspense, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Lock, Loader2, Stethoscope, WifiOff } from 'lucide-react';

import { getCachedSession, loginDoctor } from '@/services/auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { QuotaAlert } from './quota-alert';

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center text-sm text-neutral-500">লোড হচ্ছে…</div>}>
      <LoginFormContent />
    </Suspense>
  );
}

function LoginFormContent() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [cachedUser, setCachedUser] = useState<string | null>(null);

  useEffect(() => {
    const syncStatus = () => {
      setIsOnline(navigator.onLine);
      const session = getCachedSession();
      setCachedUser(session ? session.doctorName || session.email : null);
    };
    const t = setTimeout(syncStatus, 0);
    window.addEventListener('online', syncStatus);
    window.addEventListener('offline', syncStatus);
    return () => {
      clearTimeout(t);
      window.removeEventListener('online', syncStatus);
      window.removeEventListener('offline', syncStatus);
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await loginDoctor(email, password);
      router.push('/patients');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResetDatabase = async () => {
    if (typeof window === 'undefined') return;
    const confirmed = window.confirm('লোকাল ব্রাউজার ক্যাশ মুছে ফেলতে চান? সিঙ্ক না হওয়া ডাটা মুছে যাবে।');
    if (!confirmed) return;
    try {
      if (window.indexedDB) window.indexedDB.deleteDatabase('medrecord');
      Object.keys(localStorage)
        .filter((k) => k.startsWith('medrecord_'))
        .forEach((k) => localStorage.removeItem(k));
    } catch {}
    window.location.reload();
  };

  const errLower = error?.toLowerCase() ?? '';
  const isQuotaError = Boolean(
    errLower && (errLower.includes('quotaexceedederror') || errLower.includes('backing store') || errLower.includes('storage quota')),
  );

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-md border-slate-200 shadow-xl bg-white rounded-2xl">
        <CardHeader className="text-center pb-3 space-y-2">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-600 to-emerald-700 text-white shadow-sm">
            <Stethoscope className="h-6 w-6" />
          </div>
          <CardTitle className="text-xl font-bold text-slate-900">MedRecord লগইন</CardTitle>
          <CardDescription className="text-xs text-slate-500">
            অ্যাডমিন প্রদত্ত ইমেইল ও পাসওয়ার্ড দিয়ে আপনার চেম্বারে প্রবেশ করুন। যেকোনো ডিভাইস থেকে লগইন করলে আপনার সব ডাটা স্বয়ংক্রিয়ভাবে সিঙ্ক হবে।
          </CardDescription>
        </CardHeader>

        <form onSubmit={handleSubmit}>
          <CardContent className="space-y-3 text-xs pt-1">
            {!isOnline && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-amber-900 flex items-center gap-2 text-[11px] font-medium">
                <WifiOff className="h-4 w-4 shrink-0 text-amber-600" />
                <span>অফলাইন মোড — নতুন লগইনের জন্য ইন্টারনেট প্রয়োজন।</span>
              </div>
            )}

            {cachedUser && (
              <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] text-teal-900">
                  চলমান সেশন: <b>{cachedUser}</b>
                </span>
                <button
                  type="button"
                  onClick={() => router.push('/patients')}
                  className="text-[11px] font-bold text-teal-800 bg-white border border-teal-300 px-2.5 py-1 rounded-lg hover:bg-teal-100"
                >
                  প্রবেশ করুন →
                </button>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800 text-xs space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                  <p className="text-[11px] leading-relaxed font-medium">{error}</p>
                </div>
                {isQuotaError && <QuotaAlert onResetDatabase={handleResetDatabase} />}
              </div>
            )}

            <div>
              <Label htmlFor="login-email" className="text-xs font-bold text-slate-700">ইমেইল ঠিকানা (Email Address) *</Label>
              <Input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                placeholder="doctor@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 h-10 text-xs rounded-xl border-slate-300"
              />
            </div>

            <div>
              <Label htmlFor="login-password" className="text-xs font-bold text-slate-700">পাসওয়ার্ড (Password) *</Label>
              <Input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 h-10 text-xs rounded-xl border-slate-300"
              />
            </div>
          </CardContent>

          <CardFooter className="flex flex-col gap-3 pt-2 pb-5">
            <Button
              type="submit"
              disabled={loading}
              className="w-full h-10 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs gap-2"
            >
              {loading ? <><Loader2 className="h-4 w-4 animate-spin" /> যাচাই হচ্ছে…</> : 'লগইন করুন (Sign In)'}
            </Button>

            <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500 text-center">
              <Lock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span>নতুন অ্যাকাউন্ট বা পাসওয়ার্ড পরিবর্তনের জন্য অ্যাডমিনের সাথে যোগাযোগ করুন।</span>
            </div>
          </CardFooter>
        </form>
      </Card>
    </div>
  );
}
