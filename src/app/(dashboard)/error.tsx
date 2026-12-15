'use client';

import { useEffect } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Dashboard runtime error caught by boundary:', error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl border border-rose-200 bg-white p-6 shadow-md text-center space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-bold text-slate-900">সাময়িক একটি ত্রুটি ঘটেছে</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            চিন্তার কিছু নেই — আপনার লেখা প্রেসক্রিপশন ও রোগীর সমস্ত তথ্য নিরাপদে সংরক্ষিত আছে।
          </p>
          {error?.message && (
            <p className="text-[11px] font-mono text-rose-700 bg-rose-50 rounded-lg p-2 break-all">
              {error.message}
            </p>
          )}
        </div>
        <div className="flex justify-center gap-2">
          <Button
            type="button"
            onClick={() => reset()}
            className="bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold h-9 px-4 rounded-xl"
          >
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            পুনরায় লোড করুন (ডাটা নিরাপদ)
          </Button>
        </div>
      </div>
    </div>
  );
}
