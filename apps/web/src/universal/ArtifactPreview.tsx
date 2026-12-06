export function ArtifactPreview({ title, content }: { title: string; content: string }) {
  return (
    <iframe
      title={title}
      sandbox=""
      referrerPolicy="no-referrer"
      className="h-[60vh] w-full rounded-lg border border-border bg-white"
      srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'">${content}`}
    />
  );
}
