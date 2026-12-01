import { useEffect, useState } from "react";
import { useApp } from "@/context";
import { apiFetch } from "@/lib/http";

export { apiFetch };

export function useApi<T>(path: string | null) {
  const { refreshToken } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    setLoading(true);
    apiFetch(path)
      .then(async (response) => {
        if (!response.ok) throw new Error(await response.text());
        return response.json() as Promise<T>;
      })
      .then((json) => {
        if (!cancelled) {
          setData(json);
          setError(null);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message || "Request failed");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, refreshToken]);

  return { data, error, loading };
}

export async function downloadCsv(query: string, filename = "fleet-intelligence.csv") {
  const response = await apiFetch(`/api/export.csv?${query}`);
  if (!response.ok) throw new Error(await response.text());
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
