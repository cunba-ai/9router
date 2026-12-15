import ApiKeysPageClient from "./ApiKeysPageClient";

// Rendered directly (no Suspense): the client component does not use
// useSearchParams, and wrapping a non-suspending client component in Suspense
// makes the static prerender emit a fallback boundary that never resolves on a
// direct load. The component renders its own CardSkeleton while loading.
export default function ApiKeysPage() {
  return <ApiKeysPageClient />;
}
