import { useEffect, useRef, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Maximize2 } from "lucide-react";
import { formatDuration } from "../lib/videos";

export const Route = createFileRoute("/videos/$videoId")({
  head: () => ({
    meta: [{ title: "Watch Video — TRUSTGRID" }],
  }),
  component: StandaloneVideoViewerPage,
});

type PublicVideoPayload = {
  id: string;
  title: string;
  authorName?: string;
  /** Present instead of authorName when staff open the page. */
  author?: { name: string };
  durationSec: number;
  createdAt: string;
  playbackUrl: string;
  description?: string;
};

function StandaloneVideoViewerPage() {
  const { videoId } = Route.useParams();
  const [video, setVideo] = useState<PublicVideoPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/videos/${encodeURIComponent(videoId)}`, { credentials: "include" })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          video?: PublicVideoPayload;
          playbackUrl?: string;
          error?: string;
        };
        if (!active) return;
        if (!res.ok || !data.video) {
          setError(data.error || "Sign in to view this video submission.");
          return;
        }
        setVideo({
          ...data.video,
          playbackUrl: data.playbackUrl ?? "",
        });
      })
      .catch(() => {
        if (active) setError("Could not load video playback.");
      });
    return () => {
      active = false;
    };
  }, [videoId]);

  if (error) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm space-y-4">
          <p className="text-sm font-semibold text-slate-900">{error}</p>
          <Link
            to="/student/login"
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Go to Student Portal
          </Link>
        </div>
      </div>
    );
  }

  if (!video) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center text-sm">
        Loading video…
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white p-4 sm:p-8">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex items-center justify-between">
          <Link
            to="/student/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-300 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
            Student Portal
          </Link>
          <button
            type="button"
            onClick={() => void videoRef.current?.requestFullscreen?.().catch(() => {})}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Fullscreen
          </button>
        </div>

        <div className="overflow-hidden rounded-3xl bg-black aspect-video shadow-2xl border border-slate-800">
          <video
            ref={videoRef}
            src={video.playbackUrl}
            controls
            playsInline
            className="h-full w-full object-contain"
          />
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <h1 className="text-lg font-bold">{video.title}</h1>
          <p className="mt-1 text-xs text-slate-400">
            {video.authorName || video.author?.name} · {formatDuration(video.durationSec)}
          </p>
          {video.description && <p className="mt-3 text-xs text-slate-300">{video.description}</p>}
        </div>
      </div>
    </div>
  );
}
