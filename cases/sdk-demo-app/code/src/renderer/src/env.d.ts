/// <reference types="vite/client" />

import type { PreloadApi } from '../../preload/index';

declare global {
  interface Window {
    sdkDemo: PreloadApi;
  }
}

export {}