import type { Request, Response } from 'express';

type RequestEvents = Pick<Request, 'aborted' | 'once' | 'removeListener'>;
type ResponseEvents = Pick<Response, 'writableEnded' | 'once' | 'removeListener'>;

/** Run cancellation only when the client connection closes before a response completes. */
export function bindClientDisconnect(
  req: RequestEvents,
  res: ResponseEvents,
  cancel: () => void,
): () => void {
  let bound = true;
  let cancelled = false;
  const onDisconnect = () => {
    if (bound && !cancelled && !res.writableEnded) {
      cancelled = true;
      cancel();
    }
  };

  req.once('aborted', onDisconnect);
  res.once('close', onDisconnect);
  if (req.aborted) onDisconnect();

  return () => {
    if (!bound) return;
    bound = false;
    req.removeListener('aborted', onDisconnect);
    res.removeListener('close', onDisconnect);
  };
}
