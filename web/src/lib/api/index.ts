// 通过 VITE_API_MODE 切换：mock（默认）/ real
import { mockApi } from './mock';
import { realApi } from './real';

export const isMock = (import.meta.env.VITE_API_MODE ?? 'mock') !== 'real';
export const api = isMock ? mockApi : realApi;
export { ApiError } from './mock';
export * from './types';
