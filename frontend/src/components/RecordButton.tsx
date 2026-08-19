import { useState } from "react";
import type { SimConfig } from "../sim/engine";

interface Props {
  config: SimConfig;
  duration: number;
}

type Format = "mp4" | "gif";
type Resolution = "1080p" | "4k";

// Posts the current sim config to Flask, which re-runs the identical numpy model
// and renders a deterministic clip for slides. Nothing is stored server-side.
export default function RecordButton({ config, duration }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [format, setFormat] = useState<Format>("mp4");
  const [resolution, setResolution] = useState<Resolution>("4k");

  async function record() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/record", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...config, format, resolution, duration }),
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `Server returned ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${config.mechanismKey}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <select
          value={format}
          onChange={(e) => setFormat(e.target.value as Format)}
          className="bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-sm"
          disabled={busy}
        >
          <option value="mp4">MP4</option>
          <option value="gif">GIF</option>
        </select>
        <select
          value={resolution}
          onChange={(e) => setResolution(e.target.value as Resolution)}
          className="bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-sm disabled:opacity-50"
          disabled={busy || format === "gif"}
          title={format === "gif" ? "GIFs render at a fixed small size" : "Video resolution"}
        >
          <option value="1080p">1080p</option>
          <option value="4k">4K</option>
        </select>
        <button
          onClick={record}
          disabled={busy}
          className="flex-1 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3 py-1.5 text-sm font-medium text-white"
        >
          {busy ? "Rendering…" : "Record for slides"}
        </button>
      </div>
      <p className="text-[10px] text-slate-500">
        Renders this exact run server-side to a clean {format === "gif" ? "GIF" : `${resolution.toUpperCase()} MP4`}{" "}
        you can drop into a slide. 4K takes longer to render.
      </p>
      {error && <p className="text-xs text-red-400">Recording failed: {error}</p>}
    </div>
  );
}
