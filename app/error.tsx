"use client";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-xl rounded-xl border border-rose-300 bg-rose-50 p-6 dark:border-rose-800 dark:bg-rose-950/40">
      <h1 className="text-lg font-semibold">Something went wrong on this page.</h1>
      <p className="mt-2 text-sm">{error.message || "Unexpected error."} The API is unaffected; your data was not sent anywhere.</p>
      <button onClick={reset} className="mt-4 rounded-lg bg-emerald-700 px-3 py-2 text-sm text-white">
        Try again
      </button>
    </div>
  );
}
