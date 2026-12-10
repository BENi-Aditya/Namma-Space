export function LoadingScreen({ stage, progress }: { stage: string; progress: number }) {
  return (
    <div className="ns-center ns-loading" role="status">
      <div className="ns-bar">
        <div style={{ width: `${Math.max(3, progress)}%` }} />
      </div>
      <p>
        {stage} · {progress}%
      </p>
    </div>
  );
}
