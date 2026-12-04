import type { KinleyApi } from '../shared/api';

declare global {
  interface Window {
    kinley: KinleyApi;
  }
}

export {};
