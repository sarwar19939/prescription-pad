'use client';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center bg-slate-50 p-6 font-sans text-slate-900">
        <div className="max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm space-y-3">
          <h1 className="text-lg font-bold text-rose-700">Something went wrong</h1>
          <p className="text-sm text-slate-600">{error.message || 'An unexpected error occurred.'}</p>
          <button
            type="button"
            onClick={reset}
            className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
          >
            Try Again
          </button>
        </div>
      </body>
    </html>
  );
}
