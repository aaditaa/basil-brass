import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl py-16 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-stone-600 dark:text-stone-400">
        Try the <Link className="underline" href="/">app</Link>, the <Link className="underline" href="/architecture">architecture map</Link> or the{" "}
        <Link className="underline" href="/api-docs">API docs</Link>. API routes always answer JSON.
      </p>
    </div>
  );
}
