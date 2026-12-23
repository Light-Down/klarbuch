declare module '*/scanic-mlDetector.js' {
  interface Point { x: number; y: number }
  interface Options { modelUrl: string; numThreads: number }
  export function initializeMl(options: Options): Promise<void>;
  export function detectDocumentMl(image: HTMLImageElement, options: Options): Promise<{ success: boolean; corners: Record<'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft', Point> | null }>;
}
