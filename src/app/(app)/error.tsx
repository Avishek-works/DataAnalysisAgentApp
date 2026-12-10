"use client";

import { buttonClass } from "@/components/ui";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto mt-16 max-w-md rounded-lg border border-line bg-surface p-6 text-center">
      <h2 className="text-base font-semibold">This page could not be loaded</h2>
      <p className="mt-2 text-sm text-muted">
        Something went wrong while loading the data. No changes were made.
        {error.digest ? <span className="mt-1 block text-xs text-subtle">Reference: {error.digest}</span> : null}
      </p>
      <button onClick={reset} className={`${buttonClass("primary")} mt-4`}>
        Try again
      </button>
    </div>
  );
}
