"use client";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="panel panel-pad mx-auto max-w-xl border-err/40">
      <h1 className="text-lg font-semibold">Something went wrong on this page.</h1>
      <p className="mt-2 text-sm">{error.message || "Unexpected error."} The API is unaffected; your data was not sent anywhere.</p>
      <button onClick={reset} className="btn-primary mt-4">
        Try again
      </button>
    </div>
  );
}
