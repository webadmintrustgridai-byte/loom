import { CheckCircle2, Info } from "lucide-react";

const RECORDING_CHECKLIST = [
  "Record in a well-lit area with good lighting on your face.",
  "Keep the camera steady and avoid excessive movement.",
  "Make sure your face is clearly visible throughout the recording.",
  "Avoid noisy environments for better audio quality.",
  "Ensure a stable internet connection before uploading.",
  "Keep the camera lens clean.",
  "Stay within the recording time limit.",
  "Review your video before submitting.",
  "Do not switch applications during recording if possible.",
  "Charge your device sufficiently before starting.",
] as const;

export function VideoRecordingInstructions() {
  return (
    <section
      aria-label="Before Recording Your Video"
      className="rounded-3xl border border-indigo-200/80 bg-indigo-50/50 p-5 shadow-xs"
    >
      <div className="flex items-start gap-2.5">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-indigo-600 text-white">
          <Info className="h-4 w-4" />
        </span>
        <div>
          <h2 className="text-sm font-bold text-slate-900">Before Recording Your Video</h2>
          <p className="text-xs font-medium text-slate-600">
            For a clear video, please follow these tips:
          </p>
        </div>
      </div>

      <ul className="mt-3.5 grid gap-2 text-xs text-slate-700 md:grid-cols-2">
        {RECORDING_CHECKLIST.map((item) => (
          <li key={item} className="flex items-start gap-2 rounded-xl bg-white/80 px-3 py-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            <span className="leading-relaxed">{item}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
