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
    if (!path) {
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setData(null);
    setError(null);
    apiFetch(path)
      .then(async (response) => {
        if (!response.ok) {
          const text = await response.text();
          let message = text;
          try {
            const body = JSON.parse(text) as { detail?: unknown };
            if (typeof body.detail === "string") message = body.detail;
          } catch {
            message = text;
          }
          throw new Error(message);
        }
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
